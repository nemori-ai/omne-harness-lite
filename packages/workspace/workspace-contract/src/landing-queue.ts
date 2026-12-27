import type { InstanceId, OperationId } from './values.ts'

/** `with-agent`: sent back, or its agent was called away. It keeps its ticket and does not wait for the place. */
export type LandingTurn = Readonly<{
  copy: InstanceId
  ticket: number
  at: 'ready' | 'in' | 'with-agent'
  timesSentBack: number
  lastCause: string | null
}>

/** `untilMs` is null while the system itself is at work. */
export type LandingPlace = Readonly<{
  copy: InstanceId
  untilMs: number | null
  isRecorded: boolean
}>

export type LandingQueue = Readonly<{
  nextTicket: number
  turns: readonly LandingTurn[]
  place: LandingPlace | null
  undoings: readonly OperationId[]
  isUndoing: boolean
}>

export type LandingLimits = Readonly<{
  holdAfter: number
  giveUpAfter: number
  holdMs: number
}>

export type Acting =
  | Readonly<{ kind: 'undoing'; operation: OperationId }>
  | Readonly<{ kind: 'landing'; copy: InstanceId }>

export const EMPTY_QUEUE: LandingQueue = {
  nextTicket: 1,
  turns: [],
  place: null,
  undoings: [],
  isUndoing: false,
}

export const turnOf = (queue: LandingQueue, copy: InstanceId): LandingTurn | undefined =>
  queue.turns.find(turn => turn.copy === copy)

const holds = ({ place }: LandingQueue, copy: InstanceId): boolean => place?.copy === copy

const withTurn = (queue: LandingQueue, copy: InstanceId, change: Partial<LandingTurn>) => ({
  ...queue,
  turns: queue.turns.map(turn => (turn.copy === copy ? { ...turn, ...change } : turn)),
})

const letGo = (queue: LandingQueue, copy: InstanceId): LandingQueue =>
  holds(queue, copy) ? { ...queue, place: null } : queue

export function askToLand(queue: LandingQueue, copy: InstanceId): LandingQueue {
  const turn = turnOf(queue, copy)
  if (turn === undefined)
    return {
      ...queue,
      nextTicket: queue.nextTicket + 1,
      turns: [
        ...queue.turns,
        { copy, ticket: queue.nextTicket, at: 'ready', timesSentBack: 0, lastCause: null },
      ],
    }
  if (turn.at !== 'with-agent') return queue
  if (queue.place === null || !holds(queue, copy)) return withTurn(queue, copy, { at: 'ready' })
  return withTurn({ ...queue, place: { ...queue.place, untilMs: null } }, copy, { at: 'in' })
}

/** The one that may write now. A landing stands still while an undoing acts, and looks at the source again after it. */
export function actingIn(queue: LandingQueue): Acting | null {
  const [operation] = queue.undoings
  if (queue.isUndoing && operation !== undefined) return { kind: 'undoing', operation }
  const { place } = queue
  return place !== null && turnOf(queue, place.copy)?.at === 'in'
    ? { kind: 'landing', copy: place.copy }
    : null
}

/** Hands the place out when nobody has it. An undoing does not wait for a landing that has nothing on record yet. */
export function giveTurn(queue: LandingQueue): LandingQueue {
  if (queue.isUndoing) return queue
  if (queue.undoings.length > 0 && queue.place?.isRecorded !== true)
    return { ...queue, isUndoing: true }
  if (queue.place !== null) return queue
  const [first] = queue.turns
    .filter(({ at }) => at === 'ready')
    .toSorted((one, other) => one.ticket - other.ticket)
  if (first === undefined) return queue
  return withTurn(
    { ...queue, place: { copy: first.copy, untilMs: null, isRecorded: false } },
    first.copy,
    { at: 'in' },
  )
}

export const waitInPlace = (
  queue: LandingQueue,
  copy: InstanceId,
  untilMs: number | null,
): LandingQueue =>
  queue.place !== null && holds(queue, copy)
    ? { ...queue, place: { ...queue.place, untilMs } }
    : queue

export const recordInPlace = (queue: LandingQueue, copy: InstanceId): LandingQueue =>
  queue.place !== null && holds(queue, copy)
    ? { ...queue, place: { ...queue.place, untilMs: null, isRecorded: true } }
    : queue

export const leaveQueue = (queue: LandingQueue, copy: InstanceId): LandingQueue => ({
  ...letGo(queue, copy),
  turns: queue.turns.filter(turn => turn.copy !== copy),
})

export type SentBack = Readonly<{
  queue: LandingQueue
  outcome: 'rework' | 'rework-in-place' | 'given-up'
}>

/** `cause` names what it is sent back for: the same as the last time means that no headway was made. */
export function sendBack(
  queue: LandingQueue,
  copy: InstanceId,
  { cause, isPartly }: Readonly<{ cause: string; isPartly: boolean }>,
  nowMs: number,
  limits: LandingLimits,
): SentBack {
  const turn = turnOf(queue, copy)
  const { place } = queue
  if (turn?.at !== 'in' || place === null) return { queue, outcome: 'rework' }
  const timesSentBack = turn.timesSentBack + 1
  if (timesSentBack >= limits.giveUpAfter || turn.lastCause === cause)
    return { queue: leaveQueue(queue, copy), outcome: 'given-up' }
  const after = withTurn(queue, copy, { at: 'with-agent', timesSentBack, lastCause: cause })
  if (!isPartly && timesSentBack < limits.holdAfter)
    return { queue: letGo(after, copy), outcome: 'rework' }
  return {
    queue: { ...after, place: { ...place, untilMs: nowMs + limits.holdMs, isRecorded: isPartly } },
    outcome: 'rework-in-place',
  }
}

/** Said to be done before it came to its turn at all, with something left that keeps it from landing. It counts like being sent back. */
export function turnAway(
  queue: LandingQueue,
  copy: InstanceId,
  cause: string,
  { giveUpAfter }: Pick<LandingLimits, 'giveUpAfter'>,
): SentBack {
  const asked = turnOf(queue, copy) === undefined ? askToLand(queue, copy) : queue
  const turn = turnOf(asked, copy)!
  const timesSentBack = turn.timesSentBack + 1
  if (timesSentBack >= giveUpAfter || turn.lastCause === cause)
    return { queue: leaveQueue(asked, copy), outcome: 'given-up' }
  return {
    queue: withTurn(asked, copy, { at: 'with-agent', timesSentBack, lastCause: cause }),
    outcome: holds(asked, copy) ? 'rework-in-place' : 'rework',
  }
}

export function stepAway(queue: LandingQueue, copy: InstanceId): LandingQueue {
  const turn = turnOf(queue, copy)
  if (turn === undefined || turn.at === 'with-agent') return queue
  if (holds(queue, copy) && queue.place?.isRecorded === true) return queue
  return withTurn(letGo(queue, copy), copy, { at: 'with-agent' })
}

export type Expired = Readonly<{ copy: InstanceId; isPartly: boolean }>

/** The place comes back when its time is up, whether the agent is slow or gone. With a part in the source the landing ends there. */
export function expirePlace(
  queue: LandingQueue,
  nowMs: number,
): Readonly<{ queue: LandingQueue; expired: Expired | null }> {
  const { place } = queue
  if (place === null || place.untilMs === null || nowMs < place.untilMs)
    return { queue, expired: null }
  const { copy, isRecorded: isPartly } = place
  return {
    queue: isPartly
      ? leaveQueue(queue, copy)
      : withTurn(letGo(queue, copy), copy, { at: 'with-agent' }),
    expired: { copy, isPartly },
  }
}

export const askToUndo = (queue: LandingQueue, operation: OperationId): LandingQueue =>
  queue.undoings.includes(operation)
    ? queue
    : { ...queue, undoings: [...queue.undoings, operation] }

export const endUndoing = (queue: LandingQueue, operation: OperationId): LandingQueue => ({
  ...queue,
  isUndoing: queue.isUndoing && queue.undoings[0] !== operation,
  undoings: queue.undoings.filter(each => each !== operation),
})

export function aheadOf(queue: LandingQueue, copy: InstanceId): number {
  const turn = turnOf(queue, copy)
  if (turn?.at !== 'ready') return 0
  const before = queue.turns.filter(({ at, ticket }) => at === 'ready' && ticket < turn.ticket)
  return before.length + queue.undoings.length + (queue.place === null ? 0 : 1)
}

export const inLandingOrder = (sources: readonly InstanceId[]): readonly InstanceId[] =>
  [...new Set(sources)].toSorted()
