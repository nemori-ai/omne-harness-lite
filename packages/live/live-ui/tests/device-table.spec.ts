import { describe, expect, it } from 'vitest'
import {
  IDLE,
  step,
  type DeviceEvent,
  type DeviceState,
  type DeviceStep,
} from '../src/model/device.ts'

const PREPARING: DeviceState = { phase: 'preparing', request: 'r1' }
const AWAITING: DeviceState = { phase: 'awaiting', request: 'r1', leg: 'L1' }
const IN_CALL: DeviceState = { phase: 'in-call', request: 'r1', leg: 'L1', answer: 'A', since: 5 }

const EVENTS = {
  'press-call': { kind: 'press-call', request: 'r2' },
  'offer-reply': { kind: 'offer-reply', reply: { kind: 'leg', leg: 'L1' } },
  connected: { kind: 'connected', answer: 'A', at: 9 },
  ended: { kind: 'ended', reason: { kind: 'expired' } },
  unreachable: { kind: 'unreachable' },
  'media-lost': { kind: 'media-lost' },
  'hang-up': { kind: 'hang-up' },
} as const satisfies Readonly<Record<string, DeviceEvent>>
type Column = keyof typeof EVENTS

const SHUT = [{ kind: 'close' }, { kind: 'stop-mic' }]
const same = (state: DeviceState): DeviceStep => ({ kind: 'idempotent', state, effects: [] })
const idle = (...effects: object[]): DeviceStep =>
  ({ kind: 'execute', state: IDLE, effects }) as unknown as DeviceStep
const UNREACHABLE = 'unreachable'

/** The table of 302-tables §6 by row and column; a string is a cell the invariants rule out. */
const TABLE: Readonly<Record<string, Readonly<Record<Column, DeviceStep | typeof UNREACHABLE>>>> = {
  idle: {
    'press-call': {
      kind: 'execute',
      state: { phase: 'preparing', request: 'r2' },
      effects: [{ kind: 'prepare' }],
    },
    'offer-reply': UNREACHABLE,
    connected: same(IDLE),
    ended: same(IDLE),
    unreachable: same(IDLE),
    'media-lost': UNREACHABLE,
    'hang-up': same(IDLE),
  },
  preparing: {
    'press-call': same(PREPARING),
    'offer-reply': UNREACHABLE,
    connected: UNREACHABLE,
    ended: UNREACHABLE,
    unreachable: same(PREPARING),
    'media-lost': UNREACHABLE,
    'hang-up': idle(...SHUT),
  },
  awaiting: {
    'press-call': same(AWAITING),
    'offer-reply': same(AWAITING),
    connected: {
      kind: 'execute',
      state: { ...IN_CALL, since: 9 },
      effects: [{ kind: 'apply-answer', answer: 'A' }],
    },
    ended: idle(...SHUT, { kind: 'say', notice: { kind: 'ended', reason: { kind: 'expired' } } }),
    unreachable: idle(...SHUT, { kind: 'say', notice: { kind: 'unreachable' } }),
    'media-lost': idle({ kind: 'leave', leg: 'L1' }, ...SHUT, {
      kind: 'say',
      notice: { kind: 'media-lost' },
    }),
    'hang-up': idle({ kind: 'leave', leg: 'L1' }, ...SHUT),
  },
  'in-call': {
    'press-call': same(IN_CALL),
    'offer-reply': UNREACHABLE,
    connected: same(IN_CALL),
    ended: idle(...SHUT, { kind: 'say', notice: { kind: 'ended', reason: { kind: 'expired' } } }),
    unreachable: idle(...SHUT, { kind: 'say', notice: { kind: 'unreachable' } }),
    'media-lost': idle({ kind: 'leave', leg: 'L1' }, ...SHUT, {
      kind: 'say',
      notice: { kind: 'media-lost' },
    }),
    'hang-up': idle({ kind: 'leave', leg: 'L1' }, ...SHUT),
  },
}
const STATES: Readonly<Record<string, DeviceState>> = {
  idle: IDLE,
  preparing: PREPARING,
  awaiting: AWAITING,
  'in-call': IN_CALL,
}

const cells = Object.entries(TABLE).flatMap(([row, columns]) =>
  Object.entries(columns).map(([column, cell]) => [row, column, cell] as const),
)

describe('the device table: four states by seven events', () => {
  it('has 28 cells, each with an answer', () => {
    expect(cells).toHaveLength(28)
  })

  it.each(cells)('%s × %s', (row, column, cell) => {
    const got = step(STATES[row]!, EVENTS[column as Column])
    if (cell === UNREACHABLE) expect(got.kind).toEqual('unreachable')
    else expect(got).toEqual(cell)
  })
})

describe('the answers of an offer while awaiting', () => {
  const waiting: DeviceState = { phase: 'awaiting', request: 'r1', leg: null }
  it('a leg: keeps waiting and watches it', () => {
    expect(step(waiting, { kind: 'offer-reply', reply: { kind: 'leg', leg: 'L1' } })).toEqual({
      kind: 'execute',
      state: AWAITING,
      effects: [{ kind: 'observe', leg: 'L1' }],
    })
  })
  it('an ended leg or a refusal: back to idle, saying why', () => {
    const reason = {
      kind: 'not-opened',
      cause: { by: 'session', reason: 'agent-unsupported' },
    } as const
    expect(step(waiting, { kind: 'offer-reply', reply: { kind: 'ended', reason } })).toEqual(
      idle(...SHUT, { kind: 'say', notice: { kind: 'ended', reason } }),
    )
    const notice = { kind: 'conflict', reason: 'already-in-call' } as const
    expect(step(waiting, { kind: 'offer-reply', reply: { kind: 'refused', notice } })).toEqual(
      idle(...SHUT, { kind: 'say', notice }),
    )
  })
  it('not known: keeps waiting and asks after the same request', () => {
    expect(step(waiting, { kind: 'offer-reply', reply: { kind: 'unknown' } })).toEqual({
      kind: 'execute',
      state: waiting,
      effects: [{ kind: 'recognize', request: 'r1' }],
    })
  })
  it('hanging up before the number came leaves nothing on the server to tell', () => {
    expect(step(waiting, { kind: 'hang-up' })).toEqual(idle(...SHUT))
  })
})

describe('preparing: the column the table leaves to the device', () => {
  it('a made offer is given', () => {
    expect(step(PREPARING, { kind: 'prepared', offer: 'O' })).toEqual({
      kind: 'execute',
      state: { phase: 'awaiting', request: 'r1', leg: null },
      effects: [{ kind: 'give-offer', request: 'r1', offer: 'O' }],
    })
  })
  it.each(['mic-denied', 'no-microphone', 'offer-timeout'] as const)(
    '%s: back to idle with the reason, and no offer is given',
    kind => {
      expect(step(PREPARING, { kind: 'not-prepared', failure: { kind } })).toEqual(
        idle(...SHUT, { kind: 'say', notice: { kind } }),
      )
    },
  )
  it.each([IDLE, AWAITING, IN_CALL])('a preparation is not heard in %o', state => {
    expect(step(state, { kind: 'prepared', offer: 'O' }).kind).toEqual('unreachable')
  })
})

describe('ends that say nothing', () => {
  it.each([
    { kind: 'left' },
    { kind: 'superseded', by: 'L2' },
    { kind: 'call-closed', outcome: 'completed' },
    { kind: 'call-closed', outcome: 'interrupted' },
  ] as const)('%o', reason => {
    expect(step(IN_CALL, { kind: 'ended', reason })).toEqual(idle(...SHUT))
  })
  it('a call that failed says so', () => {
    const reason = { kind: 'call-closed', outcome: 'failed' } as const
    expect(step(IN_CALL, { kind: 'ended', reason })).toEqual(
      idle(...SHUT, { kind: 'say', notice: { kind: 'ended', reason } }),
    )
  })
})
