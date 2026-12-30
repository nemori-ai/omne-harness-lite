import type { Context } from '@deepseek-ai/cordis'
import { OPENED, type ExaminerCalls, type SessionCalls } from '@omne-harness/goal-session'
import { writeJsonText } from '@omne-harness/json-text'
import type { EntryId, SessionWorkPrincipals } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import {
  askedIn,
  BEGINNINGS,
  beginsIn,
  drivesItself,
  ENDS,
  failureIn,
  openedIn,
  reminderIn,
  ROUND_KINDS,
  type RoundEntry,
} from './drive.ts'
import type { GoalHost } from './host.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
const HEAD_KINDS = ['message.user', 'message.assistant', 'message.tool', 'message.system_reminder']
const RESULT_KINDS = ['message.tool', OPENED]
const PERSON_KINDS = ['message.user']
const REMINDER_KINDS = ['message.system_reminder']
const CALL_KINDS = ['message.assistant', 'message.tool', ...REMINDER_KINDS, OPENED]
/** What does not fit is handed on, until the session was handed on as often as it may be. */
const CANNOT_FIT = 'cannot-fit'
const HANDOFFS_SPENT = 'session.handoff-limit-reached'
const HEAD_PAGE_BYTES = 65_536
const RESULT_PAGE_BYTES = 262_144
/** How many pages back the beginning of the round in progress is looked for. */
const ROUND_PAGES = 8

export type SessionCallPorts = Readonly<{
  /** The system principal of goals: it sends the reminders a goal owes its session. */
  system: unknown
  workPrincipals(): SessionWorkPrincipals<unknown> | undefined
  host: Pick<GoalHost, 'work' | 'drivesByDefault' | 'directoryOf'>
}>

/** What goals ask of Session as this release answers it: a history is read as the session itself. */
export function sessionCallsOf(
  ctx: Context,
  ports: SessionCallPorts,
): SessionCalls & Pick<ExaminerCalls, 'reminderWith'> {
  const { host } = ports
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
    const { segment = 1 } = page.ok
    return { kind: 'read', value: { entries, next: exhausted ? null : next, segment } }
  }

  return {
    work: host.work(ctx, ports.system),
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
    drives: input => drivesItself(input, asked => host.drivesByDefault(ctx, asked)),
    async where({ tenant, session, work }) {
      const issued = await ports
        .workPrincipals()
        ?.forSession({ actor: 'maintainer', tenant, session })
      if (issued === undefined || !('ok' in issued)) return UNAVAILABLE
      return host.directoryOf(ctx, { principal: issued.ok, tenant }, work)
    },
    opened: ({ run, ...at }) => backward(at, ROUND_KINDS, openedIn(run)),
    async begins(at) {
      const first = await backward(at, BEGINNINGS, beginsIn)
      return first.kind === 'read' ? { kind: 'read', value: first.value === true } : first
    },
    async failure({ run, ...at }) {
      const failed = await backward(at, ENDS, failureIn(run))
      if (failed.kind !== 'read' || failed.value !== CANNOT_FIT) return failed
      const told = await backward(at, [HANDOFFS_SPENT], ([first]) => first !== undefined || 'more')
      if (told.kind !== 'read') return told
      return told.value === true ? { kind: 'read', value: 'handoffs-spent' } : failed
    },
    reminderWith: ({ line, ...at }) => backward(at, REMINDER_KINDS, reminderIn(line)),
    asked: at => backward(at, PERSON_KINDS, askedIn),
    resultsAfter: input => pageAfter(RESULT_KINDS, input),
    callsAfter: input => pageAfter(CALL_KINDS, input),
  }
}
