import type { Context } from '@deepseek-ai/cordis'
import { HANDED_OFF, type ExaminerCalls, type SessionCalls } from '@omne-harness/goal-session'
import { writeJsonText } from '@omne-harness/json-text'
import {
  selectedResource,
  type EntryId,
  type SessionWorkPrincipals,
} from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { definitionMappingsKey } from '../agent-adoptions/definition-mappings.ts'
import { sessionWorkingDirectoryKey } from '../session-ad03/working-directory.ts'
import { defaultModesOf } from '../session-conditions/index.ts'
import { workPortOf } from '../session-provider/work-port.ts'
import {
  askedIn,
  beforeHandedOn,
  drivesItself,
  openedIn,
  reminderIn,
  ROUND_KINDS,
  RUN_KINDS,
  type RoundEntry,
} from './drive.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
const HEAD_KINDS = ['message.user', 'message.assistant', 'message.tool', 'message.system_reminder']
const RESULT_KINDS = ['message.tool', HANDED_OFF]
const PERSON_KINDS = ['message.user']
const REMINDER_KINDS = ['message.system_reminder']
const CALL_KINDS = ['message.assistant', 'message.tool', HANDED_OFF]
const HEAD_PAGE_BYTES = 65_536
const RESULT_PAGE_BYTES = 262_144
/** How many pages back the beginning of the round in progress is looked for. */
const ROUND_PAGES = 8

export type SessionCallPorts = Readonly<{
  /** The system principal of goals: it sends the reminders a goal owes its session. */
  system: unknown
  workPrincipals(): SessionWorkPrincipals<unknown> | undefined
}>

/** What goals ask of Session as this release answers it: a history is read as the session itself. */
export function sessionCallsOf(
  ctx: Context,
  ports: SessionCallPorts,
): SessionCalls & Pick<ExaminerCalls, 'reminderWith'> {
  const scope = ctx.intercept(sessionKey, { caller: 'reader' })
  const reader = () => scope.get(sessionKey, false) as SessionService | undefined
  /** The history of a session, read as the session itself. Undefined: not readable now. */
  async function historyOf({ tenant, session }: Parameters<SessionCalls['head']>[0]) {
    const issued = await ports
      .workPrincipals()
      ?.forSession({ actor: 'maintainer', tenant, session })
    const service = reader()
    if (issued === undefined || service === undefined || !('ok' in issued)) return undefined
    return { history: service.history, access: { principal: issued.ok, tenant, session } }
  }
  async function backward<T>(
    at: Parameters<SessionCalls['head']>[0],
    kinds: readonly string[],
    found: (entries: readonly RoundEntry[]) => T | 'more',
  ): Promise<{ kind: 'read'; value: T | null } | typeof UNAVAILABLE> {
    const history = await historyOf(at)
    if (history === undefined) return UNAVAILABLE
    const reading = { ...history.access, kinds, pageBytes: HEAD_PAGE_BYTES }
    const entries: RoundEntry[] = []
    let page = await history.history.begin({ ...reading, from: null, direction: 'backward' })
    for (let read = 0; read < ROUND_PAGES; read += 1) {
      if (!('ok' in page)) return UNAVAILABLE
      for (const { id, kind, payload } of page.ok.entries)
        entries.push({ id, kind, payload: JSON.parse(writeJsonText(payload)) as unknown })
      const answer = found(entries)
      if (answer !== 'more') return { kind: 'read', value: answer }
      const { next, exhausted } = page.ok
      if (exhausted || next === null) break
      page = await history.history.next({ ...history.access, cursor: next })
    }
    return { kind: 'read', value: null }
  }
  const backInPart = <T>(
    { closed, ...at }: Parameters<SessionCalls['opened']>[0],
    kinds: readonly string[],
    found: (entries: readonly RoundEntry[]) => T | 'more',
  ) =>
    closed
      ? backward(at, [...kinds, HANDED_OFF], beforeHandedOn(found))
      : backward(at, kinds, found)
  type After = Parameters<SessionCalls['resultsAfter']>[0]
  /** One page of the entries of these kinds after an entry, oldest first. */
  async function pageAfter(
    kinds: readonly string[],
    { after, cursor, ...at }: After,
  ): ReturnType<SessionCalls['resultsAfter']> {
    const found = await historyOf(at)
    if (found === undefined) return UNAVAILABLE
    const reading = { ...found.access, kinds, pageBytes: RESULT_PAGE_BYTES }
    const first = () =>
      after === null
        ? found.history.begin({ ...reading, from: null, direction: 'forward' })
        : found.history.since({ ...reading, after: after as EntryId })
    const page = await (cursor === null ? first() : found.history.next({ ...found.access, cursor }))
    if (!('ok' in page)) return UNAVAILABLE
    const { next, exhausted } = page.ok
    const entries = page.ok.entries.map(entry => ({
      id: entry.id,
      kind: entry.kind,
      payload: JSON.parse(writeJsonText(entry.payload)) as unknown,
    }))
    return { kind: 'read', value: { entries, next: exhausted ? null : next } }
  }

  return {
    lines: workPortOf(ctx, ports.system),
    async head(at) {
      const found = await historyOf(at)
      if (found === undefined) return UNAVAILABLE
      const page = await found.history.begin({
        ...found.access,
        kinds: HEAD_KINDS,
        from: null,
        direction: 'backward',
        pageBytes: HEAD_PAGE_BYTES,
      })
      return 'ok' in page ? { kind: 'read', value: page.ok.entries[0]?.id ?? null } : UNAVAILABLE
    },
    async drives(input) {
      const mappings = ctx.get(definitionMappingsKey)
      const defaults =
        mappings === undefined
          ? undefined
          : defaultModesOf(mappings, name => mappings.modesFor(name))
      return drivesItself(input, defaults)
    },
    async where({ tenant, session, work }) {
      const issued = await ports
        .workPrincipals()
        ?.forSession({ actor: 'maintainer', tenant, session })
      const directories = ctx.get(sessionWorkingDirectoryKey)
      if (issued === undefined || directories === undefined || !('ok' in issued)) return UNAVAILABLE
      const held = await directories.inForce({ principal: issued.ok, tenant, snapshot: work })
      if ('unavailable' in held) return UNAVAILABLE
      const selected = selectedResource(work)
      const nowhere =
        held.state === 'unusable' || (selected.kind === 'none' && selected.why === 'emptied')
      return { kind: 'read', value: nowhere ? null : (held.directory ?? null) }
    },
    opened: part => backInPart(part, ROUND_KINDS, openedIn),
    async firstRun(at) {
      const found = await historyOf(at)
      if (found === undefined) return UNAVAILABLE
      const reading = { ...found.access, kinds: RUN_KINDS, pageBytes: HEAD_PAGE_BYTES }
      const page = await found.history.begin({ ...reading, from: null, direction: 'forward' })
      return 'ok' in page ? { kind: 'read', value: page.ok.entries[0]?.id ?? null } : UNAVAILABLE
    },
    reminderWith: ({ line, ...at }) => backward(at, REMINDER_KINDS, reminderIn(line)),
    asked: part => backInPart(part, PERSON_KINDS, askedIn),
    resultsAfter: input => pageAfter(RESULT_KINDS, input),
    callsAfter: input => pageAfter(CALL_KINDS, input),
  }
}
