import { describe, expect, it } from 'vitest'
import { decide, type LegDecision, type LegEffect, type LegOperation } from '../src/decide.ts'
import type { Leg, LegState } from '../src/values.ts'
import {
  CONNECTED,
  ENDED,
  FRESH,
  NEW_REQUEST,
  OTHER_LOGIN,
  READY,
  REF,
  SAME_REQUEST,
  STATES,
  TAKEN,
} from './world.ts'

const OPS = {
  offer: NEW_REQUEST,
  leave: { op: 'leave' },
  take: { op: 'take', call: 'c1' },
  answer: { op: 'answer', call: 'c1', answer: 'a1' },
  'not-opened': { op: 'not-opened', call: 'c1', cause: 'unreachable' },
  'call-closed': { op: 'call-closed', call: 'c1', outcome: 'completed' },
  expire: { op: 'expire', fate: 'gone' },
} as const satisfies Record<string, LegOperation>
type Column = keyof typeof OPS

const ended = (leg: Leg, reason: object): Leg =>
  ({ ...leg, phase: { state: 'ended', reason } }) as Leg
const announce = (leg: Leg): LegEffect => ({
  effect: 'announce',
  view:
    leg.phase.state === 'ended'
      ? { leg: leg.ref, state: 'ended', reason: leg.phase.reason }
      : { leg: leg.ref, state: leg.phase.state },
})
const cancel: LegEffect = { effect: 'cancel-expiry', leg: REF }
const LV2: LegDecision = {
  kind: 'unreachable',
  invariant: 'LV-2: only the call that took the offer answers, fails or closes it',
}
const NO_TIMER: LegDecision = {
  kind: 'unreachable',
  invariant: 'the expiry is cancelled when the offer is taken',
}
const fresh: Leg = {
  ref: FRESH,
  login: 'me',
  request: 'r2',
  offer: 'o2',
  phase: { state: 'ready' },
}
const superseded = ended(READY, { kind: 'superseded', by: FRESH })
// A fresh leg is opened with its expiry armed and its input given to the session, written out rather than taken from openLeg.
const opened = (login: string, request: string, offer: string): LegDecision => ({
  kind: 'execute',
  legs: [{ ref: FRESH, login, request, offer, phase: { state: 'ready' } }],
  effects: [
    { effect: 'arm-expiry', leg: FRESH },
    { effect: 'deliver-input', leg: FRESH, login },
  ],
})
const endAs = (leg: Leg, reason: object, cancelled: boolean): LegDecision => {
  const next = ended(leg, reason)
  return {
    kind: 'execute',
    legs: [next],
    effects: [...(cancelled ? [cancel] : []), announce(next)],
  }
}
const takenNow: Leg = { ...READY, phase: { state: 'taken', call: 'c1' } }
const connectedNow: Leg = { ...TAKEN, phase: { state: 'connected', call: 'c1', answer: 'a1' } }

const TABLE: Record<LegState, Record<Column, LegDecision>> = {
  ready: {
    offer: {
      kind: 'execute',
      legs: [superseded, fresh],
      effects: [cancel, announce(superseded), { effect: 'arm-expiry', leg: FRESH }],
    },
    leave: endAs(READY, { kind: 'left' }, true),
    take: {
      kind: 'execute',
      legs: [takenNow],
      effects: [cancel, { effect: 'announce', view: { leg: REF, state: 'taken' } }],
    },
    answer: LV2,
    'not-opened': LV2,
    'call-closed': LV2,
    expire: endAs(READY, { kind: 'expired' }, false),
  },
  taken: {
    offer: { kind: 'refuse', reason: 'connecting' },
    leave: endAs(TAKEN, { kind: 'left' }, false),
    take: { kind: 'idempotent', leg: TAKEN },
    answer: {
      kind: 'execute',
      legs: [connectedNow],
      effects: [
        { effect: 'push-answer', leg: REF, login: 'me', answer: 'a1' },
        { effect: 'announce', view: { leg: REF, state: 'connected' } },
      ],
    },
    'not-opened': endAs(
      TAKEN,
      { kind: 'not-opened', cause: { by: 'upstream', cause: 'unreachable' } },
      false,
    ),
    'call-closed': endAs(TAKEN, { kind: 'call-closed', outcome: 'completed' }, false),
    expire: NO_TIMER,
  },
  connected: {
    offer: { kind: 'refuse', reason: 'in-call' },
    leave: endAs(CONNECTED, { kind: 'left' }, false),
    take: { kind: 'idempotent', leg: CONNECTED },
    answer: { kind: 'idempotent', leg: CONNECTED },
    'not-opened': { kind: 'unreachable', invariant: 'an answer was handed over: the call opened' },
    'call-closed': endAs(CONNECTED, { kind: 'call-closed', outcome: 'completed' }, false),
    expire: NO_TIMER,
  },
  ended: {
    offer: opened('me', 'r2', 'o2'),
    leave: { kind: 'idempotent', leg: ENDED },
    take: { kind: 'refuse', reason: 'not-ready' },
    answer: { kind: 'refuse', reason: 'peer-gone' },
    'not-opened': { kind: 'idempotent', leg: ENDED },
    'call-closed': { kind: 'idempotent', leg: ENDED },
    expire: { kind: 'idempotent', leg: ENDED },
  },
}

const CELLS = Object.entries(TABLE).flatMap(([state, row]) =>
  Object.entries(row).map(
    ([column, answer]) => [state as LegState, column as Column, answer] as const,
  ),
)

describe('every state of a leg by every operation', () => {
  it('has 28 cells', () => expect(CELLS).toHaveLength(28))
  it.each(CELLS)('%s × %s', (state, column, answer) => {
    expect(decide(STATES[state], OPS[column])).toEqual(answer)
  })
})

describe('an offer again, in each state', () => {
  const ROWS: ReadonlyArray<readonly [LegState, LegDecision, LegDecision, LegDecision]> = [
    [
      'ready',
      { kind: 'idempotent', leg: READY },
      TABLE.ready.offer,
      { kind: 'refuse', reason: 'already-in-call' },
    ],
    [
      'taken',
      { kind: 'idempotent', leg: TAKEN },
      TABLE.taken.offer,
      { kind: 'refuse', reason: 'already-in-call' },
    ],
    [
      'connected',
      { kind: 'idempotent', leg: CONNECTED },
      TABLE.connected.offer,
      { kind: 'refuse', reason: 'already-in-call' },
    ],
    ['ended', { kind: 'idempotent', leg: ENDED }, TABLE.ended.offer, opened('other', 'r1', 'o1')],
  ]
  it.each(ROWS)(
    '%s: the same request, a new request, another login',
    (state, again, renewed, other) => {
      expect([
        decide(STATES[state], SAME_REQUEST),
        decide(STATES[state], NEW_REQUEST),
        decide(STATES[state], OTHER_LOGIN),
      ]).toEqual([again, renewed, other])
    },
  )
})

describe('a call that did not take the offer', () => {
  const other = {
    take: { op: 'take', call: 'c2' },
    answer: { op: 'answer', call: 'c2', answer: 'x' },
    'not-opened': { op: 'not-opened', call: 'c2', cause: 'refused' },
    'call-closed': { op: 'call-closed', call: 'c2', outcome: 'completed' },
  } as const satisfies Record<string, LegOperation>
  it.each([
    ['taken', TAKEN],
    ['connected', CONNECTED],
  ] as const)('is refused by a %s leg on every call-side operation', (_state, leg) => {
    expect(Object.values(other).map(operation => decide(leg, operation))).toEqual([
      { kind: 'refuse', reason: 'already-taken' },
      { kind: 'refuse', reason: 'not-taker' },
      { kind: 'refuse', reason: 'not-taker' },
      { kind: 'refuse', reason: 'not-taker' },
    ])
  })
})

describe('the two operations outside the seven', () => {
  const refused = { op: 'session-refused', reason: 'no calls here' } as const
  it('a session refusing the input ends a ready leg as not opened, with its reason', () => {
    expect(STATES_BY(refused)).toEqual([
      endAs(READY, { kind: 'not-opened', cause: { by: 'session', reason: 'no calls here' } }, true),
      {
        kind: 'unreachable',
        invariant: 'a session that did not accept the input opens no turn to take the offer',
      },
      {
        kind: 'unreachable',
        invariant: 'a session that did not accept the input opens no turn to take the offer',
      },
      { kind: 'idempotent', leg: ENDED },
    ])
  })
  it('losing the runtime ends every leg that has not ended', () => {
    expect(STATES_BY({ op: 'runtime-lost' })).toEqual([
      endAs(READY, { kind: 'runtime-lost' }, true),
      endAs(TAKEN, { kind: 'runtime-lost' }, false),
      endAs(CONNECTED, { kind: 'runtime-lost' }, false),
      { kind: 'idempotent', leg: ENDED },
    ])
  })
})

function STATES_BY(operation: LegOperation): LegDecision[] {
  return [READY, TAKEN, CONNECTED, ENDED].map(leg => decide(leg, operation))
}

describe('a ready leg whose period ran out, by where its input is', () => {
  const rearm: LegEffect = { effect: 'arm-expiry', leg: REF }
  const extended: Leg = { ...READY, phase: { state: 'ready', extended: true } }
  it.each([
    ['waiting', READY, { kind: 'execute', legs: [READY], effects: [rearm] }],
    ['waiting', extended, { kind: 'execute', legs: [extended], effects: [rearm] }],
    ['taken', READY, { kind: 'execute', legs: [extended], effects: [rearm] }],
    ['taken', extended, endAs(extended, { kind: 'expired' }, false)],
    ['gone', READY, endAs(READY, { kind: 'expired' }, false)],
    ['unknown', READY, endAs(READY, { kind: 'expired' }, false)],
  ] as const)('%s, from %o', (fate, leg, answer) => {
    expect(decide(leg, { op: 'expire', fate })).toEqual(answer)
  })
  it('an extended leg still looks ready to the device', () => {
    const view = decide(extended, { op: 'leave' })
    expect(view.kind).toEqual('execute')
  })
})
