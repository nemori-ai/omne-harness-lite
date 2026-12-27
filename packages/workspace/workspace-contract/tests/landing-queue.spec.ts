import { expect, it } from 'vitest'
import {
  EMPTY_QUEUE,
  actingIn,
  aheadOf,
  askToLand,
  askToUndo,
  endUndoing,
  expirePlace,
  giveTurn,
  inLandingOrder,
  leaveQueue,
  recordInPlace,
  sendBack,
  stepAway,
  turnAway,
  turnOf,
  waitInPlace,
  type InstanceId,
  type LandingLimits,
  type LandingQueue,
  type OperationId,
} from '@omne-harness/workspace-contract'

const [a, b, c] = ['wsi_a', 'wsi_b', 'wsi_c'] as unknown as [InstanceId, InstanceId, InstanceId]
const undo = 'undo-1' as OperationId
const LIMITS: LandingLimits = { holdAfter: 2, giveUpAfter: 5, holdMs: 100 }

const asked = (...copies: readonly InstanceId[]) => copies.reduce(askToLand, EMPTY_QUEUE)
const inPlace = (queue: LandingQueue) => {
  const acting = actingIn(queue)
  return acting?.kind === 'landing' ? acting.copy : acting
}
const back = (queue: LandingQueue, copy: InstanceId, cause: string, nowMs = 0) =>
  sendBack(queue, copy, { cause, isPartly: queue.place?.isRecorded === true }, nowMs, LIMITS)

it('lets one in at a time, the one that asked first, and says how many go before', () => {
  const queue = giveTurn(asked(a, b, c))
  expect(inPlace(queue)).toBe(a)
  expect(giveTurn(queue)).toBe(queue)
  expect([a, b, c].map(copy => aheadOf(queue, copy))).toEqual([0, 1, 2])
  expect(inPlace(giveTurn(leaveQueue(queue, a)))).toBe(b)
})

it('takes the same asking once', () => {
  const queue = giveTurn(asked(a, b))
  expect(askToLand(askToLand(queue, a), b)).toBe(queue)
})

it('keeps the ticket of one that is sent back, so that it goes before those that asked later', () => {
  const { queue, outcome } = back(giveTurn(asked(a, b, c)), a, 'one')
  expect(outcome).toBe('rework')
  const later = askToLand(giveTurn(queue), a)
  expect(inPlace(later)).toBe(b)
  expect(inPlace(giveTurn(leaveQueue(later, b)))).toBe(a)
})

it('keeps the place for one sent back twice, for a limited time', () => {
  const once = askToLand(back(giveTurn(asked(a, b)), a, 'one').queue, a)
  const { queue, outcome } = back(giveTurn(once), a, 'two', 1_000)
  expect(outcome).toBe('rework-in-place')
  expect(giveTurn(queue)).toBe(queue)
  expect(inPlace(askToLand(queue, a))).toBe(a)

  expect(expirePlace(queue, 1_099)).toEqual({ queue, expired: null })
  const over = expirePlace(queue, 1_100)
  expect(over.expired).toEqual({ copy: a, isPartly: false })
  expect(inPlace(giveTurn(over.queue))).toBe(b)
  expect(turnOf(over.queue, a)).toMatchObject({ ticket: 1, at: 'with-agent', timesSentBack: 2 })
})

it('keeps the place at once for one that is partly in the source, and ends its landing when the time is up', () => {
  const { queue, outcome } = back(recordInPlace(giveTurn(asked(a, b)), a), a, 'one', 0)
  expect(outcome).toBe('rework-in-place')
  const over = expirePlace(queue, 100)
  expect(over.expired).toEqual({ copy: a, isPartly: true })
  expect(turnOf(over.queue, a)).toBeUndefined()
  expect(inPlace(giveTurn(over.queue))).toBe(b)
})

it.each([
  ['the same as the last time', ['one', 'one'], 'given-up'],
  ['something else each time, up to the limit', ['1', '2', '3', '4', '5'], 'given-up'],
  ['something else each time, below it', ['1', '2', '3', '4'], 'rework-in-place'],
])('sends back for %s and then answers %s', (_name, causes, last) => {
  let queue = asked(a)
  let outcome = ''
  for (const cause of causes) {
    const sent = back(giveTurn(askToLand(queue, a)), a, cause)
    queue = sent.queue
    outcome = sent.outcome
  }
  expect(outcome).toBe(last)
  expect(turnOf(queue, a) === undefined).toBe(last === 'given-up')
})

it('undoes before a line that settles in place, when nothing of it came to the source', () => {
  const recorded = recordInPlace(
    giveTurn(askToLand(back(giveTurn(asked(a)), a, 'one').queue, a)),
    a,
  )
  const nothing = { cause: 'two', isPartly: false }
  const { queue, outcome } = sendBack(recorded, a, nothing, 0, LIMITS)
  expect(outcome).toBe('rework-in-place')
  expect(actingIn(giveTurn(askToUndo(queue, undo)))).toEqual({ kind: 'undoing', operation: undo })
  expect(expirePlace(queue, 100).expired).toEqual({ copy: a, isPartly: false })
})

it('lets the next one in when an agent is called away, unless what it writes is on record', () => {
  const waiting = waitInPlace(giveTurn(asked(a, b)), a, 500)
  const away = stepAway(waiting, a)
  expect(inPlace(giveTurn(away))).toBe(b)
  expect(turnOf(away, a)).toMatchObject({ ticket: 1, at: 'with-agent', timesSentBack: 0 })
  const recorded = recordInPlace(waiting, a)
  expect(stepAway(recorded, a)).toBe(recorded)
  expect(recorded.place?.untilMs).toBeNull()
  expect(stepAway(recorded, c)).toBe(recorded)
})

it('gives the place back when the session does not answer in time', () => {
  const { queue, expired } = expirePlace(waitInPlace(giveTurn(asked(a, b)), a, 500), 500)
  expect(expired).toEqual({ copy: a, isPartly: false })
  expect(inPlace(giveTurn(queue))).toBe(b)
})

it('undoes before it lands, without waiting for a landing that has nothing on record', () => {
  const queue = giveTurn(asked(a, b))
  const undoing = giveTurn(askToUndo(askToUndo(queue, undo), undo))
  expect(actingIn(undoing)).toEqual({ kind: 'undoing', operation: undo })
  expect(inPlace(endUndoing(undoing, undo))).toBe(a)

  const recorded = askToUndo(recordInPlace(queue, a), undo)
  expect(inPlace(giveTurn(recorded))).toBe(a)
  expect(actingIn(giveTurn(leaveQueue(recorded, a)))).toEqual({ kind: 'undoing', operation: undo })
})

it('takes the places of several sources in one order, whoever asks', () => {
  expect(inLandingOrder([c, a, b, a])).toEqual([a, b, c])
  expect(inLandingOrder([b, c, a])).toEqual([a, b, c])
})

it('counts one that is turned away before its turn like one that is sent back, and keeps its ticket', () => {
  const once = turnAway(EMPTY_QUEUE, a, 'one', LIMITS)
  expect(once.outcome).toBe('rework')
  expect(turnOf(once.queue, a)).toMatchObject({ at: 'with-agent', ticket: 1, timesSentBack: 1 })
  const waiting = askToLand(once.queue, b)
  expect(inPlace(giveTurn(waiting))).toBe(b)
  expect(inPlace(giveTurn(askToLand(waiting, a)))).toBe(a)

  const causes = ['two', 'three', 'four']
  const often = causes.reduce((queue, cause) => turnAway(queue, a, cause, LIMITS).queue, waiting)
  expect(turnAway(often, a, 'five', LIMITS).outcome).toBe('given-up')
  const same = turnAway(waiting, a, 'one', LIMITS)
  expect([same.outcome, turnOf(same.queue, a)]).toEqual(['given-up', undefined])
})

it('keeps the place of one that is turned away while the place is kept for it', () => {
  const once = askToLand(back(giveTurn(asked(a, b)), a, 'one').queue, a)
  const { queue } = back(giveTurn(once), a, 'two', 1_000)
  const turned = turnAway(queue, a, 'three', LIMITS)
  expect(turned.outcome).toBe('rework-in-place')
  expect(turned.queue.place).toEqual(queue.place)
})
