import type { Message } from '@omne-harness/message'
import type { SessionId } from './identity.ts'

/** A moment of the model view of a session: an epoch, the rows up to `upper`, and the log position then. */
export type ForkPoint = Readonly<{ epoch: string; upper: string; position: string }>

export type SessionFork = Readonly<{ source: SessionId; point: ForkPoint }>

/** What the source shows at a point: `rows` and `next` of its epoch (null: none), and if its calls are `settled`. */
export type ForkFacts = Readonly<{
  rows: string | null
  next: Message['role'] | null
  current: boolean
  running: boolean
  /** No entry of the rows up to `upper` lies above this position. */
  floor: string
  tail: string
  settled?: boolean
}>

export type ForkPointJudgment = 'boundary' | 'unknown-epoch' | 'out-of-bounds' | 'not-a-boundary'

const COUNT = /^[1-9][0-9]*$/u

function withinBounds(point: ForkPoint, facts: ForkFacts & { rows: string }): boolean {
  if (!COUNT.test(point.upper) || !COUNT.test(point.position)) return false
  const position = BigInt(point.position)
  return (
    BigInt(point.upper) <= BigInt(facts.rows) &&
    position >= BigInt(facts.floor) &&
    position <= BigInt(facts.tail)
  )
}

/** A point is legal before an assistant message, after answered calls and before no result, or idle and whole. */
export function judgeForkPoint(point: ForkPoint, facts: ForkFacts): ForkPointJudgment {
  const { rows } = facts
  if (rows === null) return 'unknown-epoch'
  if (!withinBounds(point, { ...facts, rows })) return 'out-of-bounds'
  if (facts.next === 'assistant') return 'boundary'
  if (facts.settled === true && facts.next !== 'tool') return 'boundary'
  const idleWhole = facts.next === null && point.upper === rows && facts.current && !facts.running
  return idleWhole ? 'boundary' : 'not-a-boundary'
}

/** The position of the next entry a session writes: after its own last, or after the point it forked at. */
export function ownPositionAfter(last: string | null, point: ForkPoint | null): bigint {
  if (last !== null) return BigInt(last) + 1n
  return point === null ? 1n : BigInt(point.position) + 1n
}

/** The point before the asking message, an assistant message the session wrote itself: the input of that request. */
export function forkPointBefore(
  epoch: string,
  asking: Readonly<{ seq: string; role: string }> | undefined,
  tail: string,
): ForkPoint | null {
  if (asking === undefined || asking.role !== 'assistant' || BigInt(asking.seq) < 2n) return null
  return { epoch, upper: String(BigInt(asking.seq) - 1n), position: tail }
}

export function forkPointText(point: ForkPoint): string {
  return JSON.stringify([point.epoch, point.upper, point.position])
}

export function parseForkPoint(text: string): ForkPoint | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!Array.isArray(value) || value.length !== 3) return null
  const [epoch, upper, position] = value as unknown[]
  return typeof epoch === 'string' && typeof upper === 'string' && typeof position === 'string'
    ? { epoch, upper, position }
    : null
}
