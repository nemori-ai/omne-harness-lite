import { describe, expect, it } from 'vitest'
import { liveProtocol } from '@omne-harness/live-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = liveProtocol
const session = 'a'.repeat(64)
const leg = 'c2VjcmV0LWxlZy1yZWYtMDE'
const ENDS = [
  { kind: 'left' },
  { kind: 'expired' },
  { kind: 'runtime-lost' },
  { kind: 'not-opened', cause: { by: 'upstream', cause: 'refused' } },
  { kind: 'not-opened', cause: { by: 'upstream', cause: 'refused', why: 'credential' } },
  { kind: 'not-opened', cause: { by: 'upstream', cause: 'unreachable' } },
  { kind: 'not-opened', cause: { by: 'upstream', cause: 'unknown' } },
  { kind: 'not-opened', cause: { by: 'session', reason: 'agent-unsupported' } },
  { kind: 'not-opened', cause: { by: 'session', reason: 'no-model' } },
  {
    kind: 'not-opened',
    cause: { by: 'session', reason: 'session-unusable', why: 'stopped-before-call' },
  },
  { kind: 'not-opened', cause: { by: 'session', reason: 'session-unusable' } },
  { kind: 'not-opened', cause: { by: 'session', reason: 'denied' } },
  { kind: 'call-closed', outcome: 'completed' },
  { kind: 'superseded', by: 'bmV3LWxlZw' },
]
const VIEWS = [
  ...(['ready', 'taken', 'connected'] as const).map(state => ({ leg, state })),
  ...ENDS.map(reason => ({ leg, state: 'ended', reason })),
]

describe('live/v1', () => {
  it('is five operations and one observation, each for a login; nothing in it commands a call or carries sound (LV-5, LV-7)', () => {
    expect([liveProtocol.name, liveProtocol.major]).toEqual(['live', 1])
    expect(Object.keys(operations).sort()).toEqual([
      'leave',
      'offer',
      'recognize',
      'sources',
      'switch',
    ])
    expect(Object.keys(observations)).toEqual(['leg'])
    const columns = Object.entries(operations).map(([name, each]) => [
      name,
      each.identity,
      each.effect,
      each.limit,
      each.countsAsAccess,
      Object.keys(each.outcomes).sort(),
    ])
    expect(columns).toEqual([
      [
        'offer',
        'login',
        'commit',
        'input',
        true,
        ['basis-unavailable', 'conflict', 'denied', 'protocol-rejected', 'succeeded', 'unknown'],
      ],
      [
        'recognize',
        'login',
        'read',
        'small',
        true,
        ['basis-unavailable', 'denied', 'not-found', 'protocol-rejected', 'succeeded'],
      ],
      [
        'leave',
        'login',
        'commit',
        'small',
        true,
        ['basis-unavailable', 'denied', 'not-found', 'protocol-rejected', 'succeeded', 'unknown'],
      ],
      [
        'sources',
        'login',
        'read',
        'small',
        true,
        ['basis-unavailable', 'denied', 'protocol-rejected', 'succeeded'],
      ],
      [
        'switch',
        'login',
        'commit',
        'small',
        true,
        ['basis-unavailable', 'denied', 'not-found', 'protocol-rejected', 'succeeded', 'unknown'],
      ],
    ])
    expect([operations.sources.since, operations.switch.since]).toEqual([2, 2])
    expect([observations.leg.identity, observations.leg.ends]).toEqual(['login', ['ended']])
  })

  it('gives an offer of a session and answers with the leg, in any state, or the call that already holds it', () => {
    const body = {
      tenant,
      session,
      request: 'press-1',
      offer: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n',
    }
    expectRoundTrip(operations.offer.body, body)
    for (const bad of [
      { ...body, offer: '' },
      { ...body, request: '' },
      { ...body, session: 'not-a-session' },
      { ...body, login: 'x' },
    ])
      expect(readSample(operations.offer.body, bad).ok).toBe(false)
    for (const view of VIEWS) expectRoundTrip(operations.offer.outcomes.succeeded, view)
    for (const reason of ['already-in-call', 'connecting', 'in-call'])
      expectRoundTrip(operations.offer.outcomes.conflict, { reason })
    expect(readSample(operations.offer.outcomes.conflict, { reason: 'not-ready' }).ok).toBe(false)
    expect(readSample(operations.offer.outcomes.succeeded, { leg, state: 'ended' }).ok).toBe(false)
    const free = { kind: 'not-opened', cause: { by: 'session', reason: 'not-allowed' } }
    expect(
      readSample(operations.offer.outcomes.succeeded, { leg, state: 'ended', reason: free }).ok,
    ).toBe(false)
  })

  it('reads the input sources of a session, chooses them with an offer, and switches one in a call (revision 2)', () => {
    const offer = { tenant, session, request: 'press-1', offer: 'v=0' }
    expectRoundTrip(operations.offer.body, { ...offer, sources: ['test.ticker'] })
    expectRoundTrip(operations.offer.body, { ...offer, sources: [] })
    expectRoundTrip(operations.sources.body, { tenant, session })
    const on = { source: 'test.ticker', label: 'Ticker', default: false, on: true }
    const clash = { source: 'notes.screen', conflict: true }
    expectRoundTrip(operations.sources.outcomes.succeeded, { sources: [on, clash] })
    expectRoundTrip(operations.sources.outcomes.succeeded, { sources: [] })
    expect(
      readSample(operations.sources.outcomes.succeeded, { sources: [{ source: 'x' }] }).ok,
    ).toBe(false)
    const turn = { tenant, session, leg, source: 'test.ticker', on: false }
    expectRoundTrip(operations.switch.body, turn)
    expect(readSample(operations.switch.body, { ...turn, on: 'no' }).ok).toBe(false)
    expectRoundTrip(operations.switch.outcomes.succeeded, on)
    expectRoundTrip(operations.switch.outcomes['not-found'], {})
  })

  it('asks after the same request, and leaves a leg by its number', () => {
    expectRoundTrip(operations.recognize.body, { tenant, session, request: 'press-1' })
    expectRoundTrip(operations.leave.body, { tenant, session, leg })
    for (const name of ['recognize', 'leave'] as const) {
      for (const view of VIEWS) expectRoundTrip(operations[name].outcomes.succeeded, view)
      expectRoundTrip(operations[name].outcomes['not-found'], {})
    }
  })

  it('watches one leg: what it is now and every change, and the answer as a frame of its own', () => {
    expectRoundTrip(observations.leg.open, { tenant, session, leg })
    for (const view of VIEWS) expectRoundTrip(observations.leg.frame, { kind: 'changed', view })
    expectRoundTrip(observations.leg.frame, { kind: 'answer', answer: 'v=0\r\nanswer' })
    for (const bad of [
      { kind: 'answer', answer: '' },
      { kind: 'command', type: 'session.close' },
      { kind: 'audio', bytes: 'AAAA' },
    ])
      expect(readSample(observations.leg.frame, bad).ok).toBe(false)
  })
})
