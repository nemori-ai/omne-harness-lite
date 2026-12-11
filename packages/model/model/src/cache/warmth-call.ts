import type { CallState, DispatchRecord } from '@omne-harness/model-contract'
import { dueOf, judgeKeepAlive, type KeepAlivePolicy, type KeptEntry } from './keep-alive.ts'

export type WarmthStanding =
  | Readonly<{ kind: 'idle' }>
  /** The facts a keep-alive needs are not there: nothing went out, or it left no entry that lives. */
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'due'; at: string }>
  | Readonly<{ kind: 'send'; carries: DispatchRecord }>
  | Readonly<{ kind: 'stop'; why: 'over' | 'spent' | 'late' | 'failed' }>

const WENT: readonly DispatchRecord['send'][] = ['started', 'unknown']

/** The seconds the entry of this dispatch lives: the longest its marks say, or what an upstream that caches by itself keeps. */
function lifetimeOf(record: DispatchRecord): number | null {
  const wire = record.materialization?.receipt.wire
  if (wire === undefined) return null
  const marks = wire.prefix.marks.flatMap(mark =>
    mark.lifetime === null ? [] : [Number(mark.lifetime)],
  )
  const kept = marks.length === 0 ? (wire.kept ?? null) : String(Math.max(...marks))
  return kept === null ? null : Number(kept)
}

/** A keep-alive that went out and reported nothing: whether it read the entry is not known, and it is not sent again. */
const unproven = (record: DispatchRecord | undefined): boolean =>
  record?.keepAlive === true && record.account === null

/** What the entry of the chain stands at: the last dispatch that went out, and the keep-alives since the last real one. */
function entryOf(dispatches: readonly DispatchRecord[]): KeptEntry | null {
  const went = dispatches.filter(record => WENT.includes(record.send))
  const last = went.at(-1)
  const sentAt = last === undefined ? null : (last.instants?.sent ?? null)
  const lifetime = last === undefined ? null : lifetimeOf(last)
  if (last === undefined || sentAt === null || lifetime === null) return null
  const since = went.length - 1 - went.findLastIndex(record => record.keepAlive !== true)
  return { touchedMs: Date.parse(sentAt), lifetimeMs: lifetime * 1000, sent: since }
}

/** What is to be done about the warmth of one call now: nothing, wait until an instant, send one, or stop. */
export function warmthOf(
  input: Readonly<{
    dispatches: readonly DispatchRecord[]
    wish: CallState['warmth']
    policy: KeepAlivePolicy
    now: string
  }>,
): WarmthStanding {
  const { wish, policy } = input
  if (wish === undefined) return { kind: 'idle' }
  const went = input.dispatches.filter(record => WENT.includes(record.send))
  if (unproven(went.at(-1))) return { kind: 'stop', why: 'failed' }
  const entry = entryOf(input.dispatches)
  if (entry === null) return { kind: 'unknown' }
  const now = Date.parse(input.now)
  const due = dueOf(entry, policy)
  if (due === null) return { kind: 'stop', why: 'late' }
  if (now < due) return { kind: 'due', at: new Date(due).toISOString() }
  const verdict = judgeKeepAlive({
    now,
    entry,
    policy,
    last: true,
    untilMs: Date.parse(wish.until),
  })
  if (verdict.kind === 'stop')
    return verdict.why === 'not-last' ? { kind: 'unknown' } : { kind: 'stop', why: verdict.why }
  const carries = input.dispatches.filter(record => WENT.includes(record.send)).at(-1)
  return carries === undefined ? { kind: 'unknown' } : { kind: 'send', carries }
}
