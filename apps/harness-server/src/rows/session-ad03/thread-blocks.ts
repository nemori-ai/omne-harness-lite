import type { Context } from '@deepseek-ai/cordis'
import { writeJsonText } from '@omne-harness/json-text'
import { handoffLimitIn } from '@omne-harness/session-adapters/cordis'
import {
  handoffsSoFar,
  segmentOf,
  shortCallId,
  type BackgroundCallRecord,
  type HistoryEntry,
  type SessionAccess,
} from '@omne-harness/session-contract'
import {
  sessionKey,
  type SessionBlockWork,
  type SessionContextBlock,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'

export const LINEAGE_BLOCK = 'session.lineage'
export const BACKGROUND_CALLS_BLOCK = 'session.background-calls'

const PAGES = 4

export type ToldOfThread = Readonly<{
  recentSessions: number
  backgroundCalls: number
  charactersOfEach: number
}>
type Telling = Readonly<{ told: ToldOfThread; pageBytes: number }>
/** More than the work threads that are at work in one process at once. */
const THREADS_KEPT = 512

type Seen = Readonly<{ at: string; ordinal: number }>
type Kind = 'session.opened' | 'call.backgrounded'
const ORDINAL_OF: Readonly<Record<string, (payload: { ordinal?: unknown }) => unknown>> = {
  'session.created': () => 1,
  'session.opened': ({ ordinal }) => ordinal,
  'call.backgrounded': ({ ordinal }) => ordinal,
}

function seen({ at, kind, payload }: HistoryEntry): Seen[] {
  const ordinal = ORDINAL_OF[kind]?.(JSON.parse(writeJsonText(payload)) as { ordinal?: unknown })
  return at === undefined || typeof ordinal !== 'number' ? [] : [{ at, ordinal }]
}

/** When the numbered entries of a kind were written, the latest first, back to the number asked. Undefined: it cannot be read now. */
async function writtenAt(
  ctx: Context,
  access: SessionAccess<unknown>,
  kind: Kind,
  { back, pageBytes }: Readonly<{ back: number; pageBytes: number }>,
): Promise<ReadonlyMap<number, string> | undefined> {
  const service = ctx.intercept(sessionKey, { caller: 'reader' }).get(sessionKey, false) as
    | SessionService
    | undefined
  const found = new Map<number, string>()
  let page = await service?.history.begin({
    ...access,
    kinds: [kind],
    from: null,
    direction: 'backward',
    pageBytes,
  })
  for (let read = 1; ; read += 1) {
    if (service === undefined || page === undefined || !('ok' in page)) return undefined
    for (const { at, ordinal } of page.ok.entries.flatMap(seen)) found.set(ordinal, at)
    const { next, exhausted } = page.ok
    if (found.has(back) || exhausted || next === null || read >= PAGES) return found
    page = await service.history.next({ ...access, cursor: next })
  }
}

async function createdAt(ctx: Context, access: SessionAccess<unknown>, pageBytes: number) {
  const service = ctx.intercept(sessionKey, { caller: 'reader' }).get(sessionKey, false) as
    | SessionService
    | undefined
  const kinds = ['session.created']
  const from = { ...access, kinds, from: null, pageBytes }
  const page = await service?.history.begin({ ...from, direction: 'forward' })
  return page !== undefined && 'ok' in page ? page.ok.entries.flatMap(seen)[0]?.at : undefined
}

/** What was once written stays so: kept for the work threads used last, so that a step reads the log only when something new began. */
function kept<T>(most: number) {
  const values = new Map<string, T>()
  return {
    get: (key: string) => values.get(key),
    set(key: string, value: T): void {
      values.delete(key)
      values.set(key, value)
      for (const oldest of values.keys()) {
        if (values.size <= most) break
        values.delete(oldest)
      }
    },
  }
}
const threadOf = ({ tenant, session }: SessionAccess<unknown>) => JSON.stringify([tenant, session])

type Times = ReadonlyMap<number, string>

const LOOK_BACK =
  'What was said and done before this session is not in your context beyond the handoff you were given. Sessions search finds it, with the id of this conversation in sessions, and Sessions read reads it, with that id as session. Give session_number to look in one of the sessions listed here; each item found says which one it is of and at what position.'

/** What a session that follows others is told of them. Nothing while the conversation has one session. */
export function lineageBlock(
  ctx: Context,
  { told: { recentSessions }, pageBytes }: Telling,
): SessionContextBlock {
  const known = kept<Readonly<{ ordinal: number; times: Times }>>(THREADS_KEPT)
  const limit = handoffLimitIn(ctx)
  return {
    async read(access, work) {
      const ordinal = segmentOf(work)
      if (ordinal === 1) return null
      const key = threadOf(access)
      const before = known.get(key)
      const first = Math.max(2, ordinal - recentSessions + 1)
      let times = before?.ordinal === ordinal ? before.times : undefined
      if (times === undefined) {
        const [opened, created] = await Promise.all([
          writtenAt(ctx, access, 'session.opened', { back: first, pageBytes }),
          before?.times.get(1) ?? createdAt(ctx, access, pageBytes),
        ])
        if (opened === undefined || created === undefined) return undefined
        times = new Map([[1, created], ...opened])
        known.set(key, { ordinal, times })
      }
      const at = times
      const now = limit()
      if (now === null) return undefined
      const lifted = await now.lifted(access, work).catch(() => null)
      const told = [1, ...Array.from({ length: ordinal - first + 1 }, (_, n) => first + n)]
      return {
        conversation: access.session,
        this_session: ordinal,
        handoffs_so_far: handoffsSoFar(work),
        handoff_limit: lifted === true ? 'none' : now.most,
        sessions: told.map(number => ({
          session: number,
          began_at: at.get(number) ?? null,
          ...(number === ordinal ? {} : { ended_at: at.get(number + 1) ?? null }),
        })),
        ...(first > 2 ? { sessions_left_out: first - 2 } : {}),
        look_back: LOOK_BACK,
      }
    },
  }
}

const clipped = (words: string, most: number) => {
  const points = Array.from(words.trim().replace(/\s+/gu, ' '))
  return points.length <= most ? points.join('') : `${points.slice(0, most).join('')}…`
}

const callTold = (
  { ordinal, label, startedIn, stop }: BackgroundCallRecord,
  { segment, words, at }: Readonly<{ segment: number; words: number; at: string | undefined }>,
) => ({
  id: shortCallId(ordinal),
  call: [label.tool, label.command].filter(Boolean).join(' '),
  ...(label.intent === null ? {} : { intent: clipped(label.intent, words) }),
  does: clipped(label.preview, words),
  ...(at === undefined ? {} : { started_at: at }),
  ...(startedIn === segment ? {} : { started_in_session: startedIn }),
  ...(stop === undefined ? {} : { stop: `asked by ${stop.initiator}, not ended yet` }),
})

const CALLS_GO_ON =
  'These calls of this conversation still run. Each outcome comes to you by itself as a system reminder that names the id; do not make the call again. By the id, BkgToolCalls output reads what one printed so far and BkgToolCalls terminate stops it.'

/** The calls in the background that did not end yet, the latest of them. Nothing while there is none. */
export function backgroundCallsBlock(
  ctx: Context,
  { told: most, pageBytes }: Telling,
): SessionContextBlock {
  const known = kept<Times>(THREADS_KEPT)
  const startedAt = async (access: SessionAccess<unknown>, calls: readonly number[]) => {
    const key = threadOf(access)
    const before = known.get(key)
    if (before !== undefined && calls.every(ordinal => before.has(ordinal))) return before
    const written = await writtenAt(ctx, access, 'call.backgrounded', {
      back: Math.min(...calls),
      pageBytes,
    })
    if (written === undefined) return undefined
    const times = new Map(calls.flatMap(n => (written.has(n) ? [[n, written.get(n)!]] : [])))
    known.set(key, times)
    return times
  }
  return {
    async read(access, work: SessionBlockWork) {
      const open = (work.backgroundCalls ?? []).filter(({ settled }) => settled === undefined)
      if (open.length === 0) return null
      const told = open.slice(-most.backgroundCalls)
      const times = await startedAt(
        access,
        told.map(({ ordinal }) => ordinal),
      )
      const segment = segmentOf(work)
      return {
        calls: told.map(call =>
          callTold(call, { segment, words: most.charactersOfEach, at: times?.get(call.ordinal) }),
        ),
        ...(open.length > told.length ? { more: open.length - told.length } : {}),
        about: CALLS_GO_ON,
      }
    },
  }
}
