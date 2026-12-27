import {
  EMPTY_QUEUE,
  actingIn,
  aheadOf,
  askToLand,
  askToUndo,
  endUndoing,
  expirePlace,
  giveTurn,
  leaveQueue,
  recordInPlace,
  sendBack,
  stepAway,
  turnAway,
  turnOf,
  waitInPlace,
  type LandingLimits,
  type LandingQueue,
} from '../src/landing-queue.ts'
import type { InstanceId, OperationId } from '../src/values.ts'

/** `long` is the line that works for long: whatever another lands touches it, and what it lands touches nobody. */
export type Line = 'long' | 'short' | 'other'
const LINES: readonly Line[] = ['long', 'short', 'other']
const copy = (line: Line) => line as unknown as InstanceId
const UNDOING = 'undo' as OperationId

const LIMITS: LandingLimits = { holdAfter: 2, giveUpAfter: 4, holdMs: 1 }

export type TurnsPlan = Readonly<{
  ends: number
  /** Its work never passes the check. */
  failing?: Line
  /** Its files have marks in them when it says that it is done. */
  marked?: Line
  /** It is sent back for the same each time. */
  stuck?: Line
  causeOf?: (line: Line, times: number) => string
  /** Their agents may go for good. */
  mortal?: readonly Line[]
  /** An agent may be so slow that its time is up. */
  isSlow?: true
  undoings?: number
  limits?: Partial<LandingLimits>
  give?: typeof giveTurn
  afterSendBack?: (queue: LandingQueue) => LandingQueue
}>

export type Turns = Readonly<{
  queue: LandingQueue
  touched: readonly Line[]
  dead: readonly Line[]
  /** How many came to an end, landed or not. */
  ended: number
  /** How often in a row one was sent back for the same. */
  same: number
  undoings: number
  broken: string
}>

export const TURNS: Turns = {
  queue: EMPTY_QUEUE,
  touched: [],
  dead: [],
  ended: 0,
  same: 0,
  undoings: 0,
  broken: '',
}

export type OfLine = 'ask' | 'ask with marks' | 'decide' | 'step away' | 'die'
export type OfPlace = 'give' | 'write' | 'time is up' | 'ask to undo' | 'undone'

export function turnsModel(plan: TurnsPlan) {
  const limits = { ...LIMITS, ...plan.limits }
  const give = plan.give ?? giveTurn

  function handOut(turns: Turns): Turns {
    const { queue } = turns
    const given = give(queue)
    if (given === queue) return turns
    const acting = actingIn(given)
    if (acting?.kind !== 'landing') return { ...turns, queue: given }
    const ticket = turnOf(given, acting.copy)!.ticket
    const isPassedOver = queue.turns.some(each => each.at === 'ready' && each.ticket < ticket)
    return {
      ...turns,
      queue: waitInPlace(given, acting.copy, 1),
      broken: isPassedOver ? 'one that asked before was passed over' : '',
    }
  }

  const causeOf =
    plan.causeOf ??
    ((line: Line, times: number) => (plan.stuck === line ? 'the same' : `cause ${times}`))
  const mayGiveUp = (line: Line) => [plan.failing, plan.stuck, plan.marked].includes(line)
  const sameNow = (turns: Turns, line: Line, outcome: string): number =>
    plan.stuck !== line ? turns.same : outcome === 'given-up' ? 0 : turns.same + 1

  /** The one that asks with marks has no turn yet, or is with its agent. */
  function askWithMarks(turns: Turns, line: Line): Turns {
    const { queue } = turns
    const turn = turnOf(queue, copy(line))
    if (plan.marked !== line || (turn !== undefined && turn.at !== 'with-agent')) return turns
    const { place } = queue
    const cause = causeOf(line, turn?.timesSentBack ?? 0)
    const away = turnAway(queue, copy(line), cause, limits)
    const isGivenUp = away.outcome === 'given-up'
    const isMoved = !isGivenUp && JSON.stringify(away.queue.place) !== JSON.stringify(place)
    return {
      ...turns,
      queue: away.queue,
      same: sameNow(turns, line, away.outcome),
      ended: turns.ended + (isGivenUp ? 1 : 0),
      broken: isMoved ? 'one that has marks left moved the place' : '',
    }
  }

  function decide(turns: Turns, line: Line): Turns {
    const { queue, touched } = turns
    const acting = actingIn(queue)
    if (acting?.kind !== 'landing' || acting.copy !== copy(line) || turns.dead.includes(line))
      return turns
    if (!touched.includes(line) && plan.failing !== line && plan.stuck !== line) {
      const isLong = turnOf(queue, copy('long')) !== undefined && line !== 'long'
      return {
        ...turns,
        queue: leaveQueue(queue, copy(line)),
        ended: turns.ended + 1,
        touched: isLong && !touched.includes('long') ? [...touched, 'long'] : touched,
      }
    }
    const back = sendBack(
      queue,
      copy(line),
      {
        cause: causeOf(line, turnOf(queue, copy(line))!.timesSentBack),
        isPartly: queue.place?.isRecorded === true,
      },
      0,
      limits,
    )
    return {
      ...turns,
      same: sameNow(turns, line, back.outcome),
      queue:
        back.outcome === 'rework-in-place'
          ? (plan.afterSendBack?.(back.queue) ?? back.queue)
          : back.queue,
      touched: touched.filter(each => each !== line),
      ended: turns.ended + (back.outcome === 'given-up' ? 1 : 0),
      broken:
        back.outcome === 'given-up' && !mayGiveUp(line) && plan.isSlow !== true
          ? 'one in time and in order gave up'
          : '',
    }
  }

  function timeIsUp(turns: Turns): Turns {
    const { place } = turns.queue
    if (place === null) return turns
    const isGone = turns.dead.some(line => copy(line) === place.copy)
    if (!isGone && plan.isSlow !== true) return turns
    return { ...turns, queue: expirePlace(turns.queue, 1).queue }
  }

  function ofLine(turns: Turns, line: Line, act: OfLine): Turns {
    const { queue, dead } = turns
    if (turns.broken !== '' || dead.includes(line)) return turns
    if (act === 'decide') return decide(turns, line)
    if (act === 'die')
      return plan.mortal?.includes(line) === true
        ? { ...turns, dead: [...dead, line].toSorted() }
        : turns
    if (act.startsWith('ask') && turns.ended >= plan.ends) return turns
    if (act === 'ask with marks') return askWithMarks(turns, line)
    if (act === 'step away' && plan.isSlow !== true) return turns
    const next = act === 'ask' ? askToLand(queue, copy(line)) : stepAway(queue, copy(line))
    return next === queue ? turns : { ...turns, queue: next }
  }

  function ofPlace(turns: Turns, act: OfPlace): Turns {
    const { queue } = turns
    if (turns.broken !== '') return turns
    if (act === 'give') return handOut(turns)
    if (act === 'time is up') return timeIsUp(turns)
    if (act === 'ask to undo')
      return turns.undoings >= (plan.undoings ?? 0)
        ? turns
        : { ...turns, undoings: turns.undoings + 1, queue: askToUndo(queue, UNDOING) }
    const acting = actingIn(queue)
    if (act === 'undone')
      return acting?.kind === 'undoing' ? { ...turns, queue: endUndoing(queue, UNDOING) } : turns
    return acting?.kind !== 'landing' || queue.place?.isRecorded === true
      ? turns
      : { ...turns, queue: recordInPlace(queue, acting.copy) }
  }

  function broken({ queue, same, broken: what }: Turns): string {
    const { place, turns, undoings, isUndoing } = queue
    if (what !== '') return what
    const inside = turns.filter(({ at }) => at === 'in')
    if (inside.length > 1 || inside.some(turn => turn.copy !== place?.copy))
      return 'one is in without the place'
    if (place !== null && turnOf(queue, place.copy) === undefined) return 'the place is nobody’s'
    if (place !== null && turnOf(queue, place.copy)?.at === 'with-agent' && place.untilMs === null)
      return 'an agent keeps the place without end'
    if (turns.some(({ timesSentBack }) => timesSentBack >= LIMITS.giveUpAfter))
      return 'one is sent back without end'
    if (same > 1) return 'one that gets nowhere is sent back again'
    const isFree = place === null && !isUndoing
    const isWanted = undoings.length > 0 || turns.some(({ at }) => at === 'ready')
    if (isFree && isWanted && actingIn(give(queue)) === null) return 'the place is free and wanted'
    if (undoings.length > 0 && !isUndoing && place?.isRecorded !== true && !give(queue).isUndoing)
      return 'an undoing waits for nothing on record'
    if (LINES.some(line => aheadOf(queue, copy(line)) > LINES.length + 1)) return 'a wrong count'
    return ''
  }
  return { ofLine, ofPlace, broken }
}
