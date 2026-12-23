import { describe, expect, it } from 'vitest'
import {
  IDLE,
  step,
  type DeviceEvent,
  type DeviceState,
  type DeviceStep,
} from '../src/model/device.ts'

const PREPARING: DeviceState = { phase: 'preparing', request: 'r1', voice: 'closed' }
const HEARD: DeviceState = { ...PREPARING, voice: 'kept' }
const QUEUED: DeviceState = {
  phase: 'awaiting',
  request: 'r1',
  leg: 'L1',
  taken: false,
  voice: 'closed',
}
const AWAITING: DeviceState = { ...QUEUED, voice: 'kept' }
const IN_CALL: DeviceState = {
  phase: 'in-call',
  request: 'r1',
  leg: 'L1',
  answer: 'A',
  since: 5,
  voice: 'kept',
}
const THROUGH: DeviceState = { ...IN_CALL, voice: 'sent' }

const EVENTS = {
  'press-call': { kind: 'press-call', request: 'r2' },
  'mic-open': { kind: 'mic-open', busy: false },
  'mic-open, busy': { kind: 'mic-open', busy: true },
  'offer-reply': { kind: 'offer-reply', reply: { kind: 'leg', leg: 'L1' } },
  taken: { kind: 'taken' },
  connected: { kind: 'connected', answer: 'A', at: 9 },
  'media-up': { kind: 'media-up' },
  ended: { kind: 'ended', reason: { kind: 'expired' } },
  left: { kind: 'ended', reason: { kind: 'left' } },
  unreachable: { kind: 'unreachable' },
  'media-lost': { kind: 'media-lost' },
  'hang-up': { kind: 'hang-up' },
} as const satisfies Readonly<Record<string, DeviceEvent>>
type Column = keyof typeof EVENTS

const SHUT = [{ kind: 'close' }, { kind: 'stop-mic' }]
const KEEP = { kind: 'keep-voice' }
const LEAVE = { kind: 'leave', leg: 'L1' }
const EXPIRED = { kind: 'ended', reason: { kind: 'expired' } }
const say = (notice: object, unsent: boolean) => ({ kind: 'say', notice, unsent })
const same = (state: DeviceState): DeviceStep => ({ kind: 'idempotent', state, effects: [] })
const go = (state: DeviceState, ...effects: object[]): DeviceStep =>
  ({ kind: 'execute', state, effects }) as unknown as DeviceStep
const idle = (...effects: object[]): DeviceStep => go(IDLE, ...effects)
const UNREACHABLE = 'unreachable'

/** Every state by every event; a string is a cell the invariants rule out. */
const TABLE: Readonly<Record<string, Readonly<Record<Column, DeviceStep | typeof UNREACHABLE>>>> = {
  idle: {
    'press-call': go({ phase: 'preparing', request: 'r2', voice: 'closed' }, { kind: 'prepare' }),
    'mic-open': UNREACHABLE,
    'mic-open, busy': UNREACHABLE,
    'offer-reply': UNREACHABLE,
    taken: same(IDLE),
    connected: same(IDLE),
    'media-up': UNREACHABLE,
    ended: same(IDLE),
    left: same(IDLE),
    unreachable: same(IDLE),
    'media-lost': UNREACHABLE,
    'hang-up': same(IDLE),
  },
  preparing: {
    'press-call': same(PREPARING),
    'mic-open': go(HEARD, KEEP),
    'mic-open, busy': same(PREPARING),
    'offer-reply': UNREACHABLE,
    taken: UNREACHABLE,
    connected: UNREACHABLE,
    'media-up': UNREACHABLE,
    ended: UNREACHABLE,
    left: UNREACHABLE,
    unreachable: same(PREPARING),
    'media-lost': idle(...SHUT, say({ kind: 'media-lost' }, false)),
    'hang-up': idle(...SHUT),
  },
  'preparing, heard': {
    'press-call': same(HEARD),
    'mic-open': same(HEARD),
    'mic-open, busy': same(HEARD),
    'offer-reply': UNREACHABLE,
    taken: UNREACHABLE,
    connected: UNREACHABLE,
    'media-up': UNREACHABLE,
    ended: UNREACHABLE,
    left: UNREACHABLE,
    unreachable: same(HEARD),
    'media-lost': idle(...SHUT, say({ kind: 'media-lost' }, true)),
    'hang-up': idle(...SHUT),
  },
  'awaiting its turn': {
    'press-call': same(QUEUED),
    'mic-open': UNREACHABLE,
    'mic-open, busy': UNREACHABLE,
    'offer-reply': same(QUEUED),
    taken: go({ ...AWAITING, taken: true } as DeviceState, KEEP),
    connected: go({ ...IN_CALL, since: 9 }, KEEP, { kind: 'apply-answer', answer: 'A' }),
    'media-up': UNREACHABLE,
    ended: idle(...SHUT, say(EXPIRED, false)),
    left: idle(...SHUT),
    unreachable: idle(...SHUT, say({ kind: 'unreachable' }, false)),
    'media-lost': idle(LEAVE, ...SHUT, say({ kind: 'media-lost' }, false)),
    'hang-up': idle(LEAVE, ...SHUT),
  },
  awaiting: {
    'press-call': same(AWAITING),
    'mic-open': UNREACHABLE,
    'mic-open, busy': UNREACHABLE,
    'offer-reply': same(AWAITING),
    taken: go({ ...AWAITING, taken: true } as DeviceState),
    connected: go({ ...IN_CALL, since: 9 }, { kind: 'apply-answer', answer: 'A' }),
    'media-up': UNREACHABLE,
    ended: idle(...SHUT, say(EXPIRED, true)),
    left: idle(...SHUT),
    unreachable: idle(...SHUT, say({ kind: 'unreachable' }, true)),
    'media-lost': idle(LEAVE, ...SHUT, say({ kind: 'media-lost' }, true)),
    'hang-up': idle(LEAVE, ...SHUT),
  },
  'in-call': {
    'press-call': same(IN_CALL),
    'mic-open': UNREACHABLE,
    'mic-open, busy': UNREACHABLE,
    'offer-reply': UNREACHABLE,
    taken: same(IN_CALL),
    connected: same(IN_CALL),
    'media-up': go(THROUGH, { kind: 'release-voice' }),
    ended: idle(...SHUT, say(EXPIRED, true)),
    left: idle(...SHUT),
    unreachable: idle(...SHUT, say({ kind: 'unreachable' }, true)),
    'media-lost': idle(LEAVE, ...SHUT, say({ kind: 'media-lost' }, true)),
    'hang-up': idle(LEAVE, ...SHUT),
  },
  'in-call, through': {
    'press-call': same(THROUGH),
    'mic-open': UNREACHABLE,
    'mic-open, busy': UNREACHABLE,
    'offer-reply': UNREACHABLE,
    taken: same(THROUGH),
    connected: same(THROUGH),
    'media-up': same(THROUGH),
    ended: idle(...SHUT, say(EXPIRED, false)),
    left: idle(...SHUT),
    unreachable: idle(...SHUT, say({ kind: 'unreachable' }, false)),
    'media-lost': idle(LEAVE, ...SHUT, say({ kind: 'media-lost' }, false)),
    'hang-up': idle(LEAVE, ...SHUT),
  },
}
const STATES: Readonly<Record<string, DeviceState>> = {
  idle: IDLE,
  preparing: PREPARING,
  'preparing, heard': HEARD,
  'awaiting its turn': QUEUED,
  awaiting: AWAITING,
  'in-call': IN_CALL,
  'in-call, through': THROUGH,
}

const cells = Object.entries(TABLE).flatMap(([row, columns]) =>
  Object.entries(columns).map(([column, cell]) => [row, column, cell] as const),
)

describe('the device table: every state by every event', () => {
  it.each(cells)('%s × %s', (row, column, cell) => {
    const got = step(STATES[row]!, EVENTS[column as Column])
    if (cell === UNREACHABLE) expect(got.kind).toEqual('unreachable')
    else expect(got).toEqual(cell)
  })
})

describe('the answers of an offer while awaiting', () => {
  const waiting: DeviceState = { ...QUEUED, leg: null } as DeviceState
  it('a leg: keeps waiting and watches it', () => {
    expect(step(waiting, { kind: 'offer-reply', reply: { kind: 'leg', leg: 'L1' } })).toEqual({
      kind: 'execute',
      state: QUEUED,
      effects: [{ kind: 'observe', leg: 'L1' }],
    })
  })
  it('an ended leg or a refusal: back to idle, saying why', () => {
    const reason = {
      kind: 'not-opened',
      cause: { by: 'session', reason: 'agent-unsupported' },
    } as const
    expect(step(waiting, { kind: 'offer-reply', reply: { kind: 'ended', reason } })).toEqual(
      idle(...SHUT, say({ kind: 'ended', reason }, false)),
    )
    const notice = { kind: 'conflict', reason: 'already-in-call' } as const
    expect(step(waiting, { kind: 'offer-reply', reply: { kind: 'refused', notice } })).toEqual(
      idle(...SHUT, say(notice, false)),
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
      state: { ...QUEUED, leg: null },
      effects: [{ kind: 'give-offer', request: 'r1', offer: 'O' }],
    })
  })
  it.each(['mic-denied', 'no-microphone', 'offer-timeout'] as const)(
    '%s: back to idle with the reason, and no offer is given',
    kind => {
      expect(step(PREPARING, { kind: 'not-prepared', failure: { kind } })).toEqual(
        idle(...SHUT, say({ kind }, false)),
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
    expect(step(THROUGH, { kind: 'ended', reason })).toEqual(
      idle(...SHUT, say({ kind: 'ended', reason }, false)),
    )
  })
})
