import { describe, expect, it } from 'vitest'
import {
  DISPATCH_STATES,
  stopConfirmed,
  transition,
  type Dispatch,
  type DispatchEvent,
  type DispatchId,
  type DispatchState,
  type Instant,
  type LineRef,
  type SessionRef,
  type TenantId,
} from '@omne-harness/dispatch-contract'

const T0 = '2026-11-20T00:00:00.000Z' as Instant
const T1 = '2026-11-20T00:00:01.000Z' as Instant
const PENDING = { kind: 'pending' }

/** A dispatch as the registry holds it in each state, with the facts that state carries. */
function dispatchIn(state: DispatchState, mode: Dispatch['mode'] = 'delegate'): Dispatch {
  const carried: Partial<Dispatch> = {
    reported: { report: { text: 'the first report', origin: 'report' }, delivery: PENDING },
    failed: { failure: { cause: 'run-failed', detail: 'the model refused' }, delivery: PENDING },
    withdrawn: { stop: 'requested', delivery: PENDING },
    'handed-off': { delivery: PENDING },
    accepted: {},
    started: {},
  }[state] as Partial<Dispatch>
  return {
    id: `dsp_${'a'.repeat(64)}` as DispatchId,
    tenant: 'tenant-1' as TenantId,
    dispatcher: 'session-parent' as SessionRef,
    line: 'session-parent' as LineRef,
    call: 'call-1',
    mode: state === 'handed-off' ? 'handoff' : mode,
    agent: 'helper',
    instruction: 'look into it',
    expectation: null,
    shape: null,
    context: null,
    place: null,
    session: 'session-child' as SessionRef,
    state,
    report: null,
    failure: null,
    stop: null,
    delivery: null,
    notice: null,
    loop: null,
    model: null,
    interrupted: null,
    acceptedAt: T0,
    changedAt: T0,
    ...carried,
  }
}

const EVENTS: Readonly<Record<DispatchEvent['kind'], DispatchEvent>> = {
  'session-created': { kind: 'session-created' },
  'session-failed': { kind: 'session-failed', detail: 'no such definition' },
  report: { kind: 'report', text: 'another report' },
  'run-ended': { kind: 'run-ended', reply: 'the final reply' },
  'run-failed': { kind: 'run-failed', detail: 'the model refused' },
  'run-cancelled': { kind: 'run-cancelled', detail: 'cancelled by the person' },
  withdraw: { kind: 'withdraw', by: 'dispatcher' },
  'dispatcher-archived': { kind: 'dispatcher-archived' },
}

/**
 * The table of the specification, one row an event and one column a state. A cell is the next
 * state, or `=` for a recall, `.` for no change, `!reason` for a refusal.
 */
const TABLE: Readonly<Record<DispatchEvent['kind'], Readonly<Record<DispatchState, string>>>> = {
  'session-created': {
    accepted: 'started',
    started: '=',
    reported: '!unreachable',
    failed: '.',
    withdrawn: '.',
    'handed-off': '=',
  },
  'session-failed': {
    accepted: 'failed',
    started: '!unreachable',
    reported: '!unreachable',
    failed: '=',
    withdrawn: '.',
    'handed-off': '!unreachable',
  },
  report: {
    accepted: '!not-started',
    started: 'reported',
    reported: '!already-reported',
    failed: '!failed',
    withdrawn: '!withdrawn',
    'handed-off': '!no-report-in-this-mode',
  },
  'run-ended': {
    accepted: '!unreachable',
    started: 'reported',
    reported: '.',
    failed: '.',
    withdrawn: '.',
    'handed-off': '.',
  },
  'run-failed': {
    accepted: '!unreachable',
    started: 'failed',
    reported: '.',
    failed: '.',
    withdrawn: '.',
    'handed-off': '.',
  },
  'run-cancelled': {
    accepted: '!unreachable',
    started: 'failed',
    reported: '.',
    failed: '.',
    withdrawn: '.',
    'handed-off': '.',
  },
  withdraw: {
    accepted: 'withdrawn',
    started: 'withdrawn',
    reported: '!already-reported',
    failed: '!failed',
    withdrawn: '=',
    'handed-off': '!cannot-withdraw-a-handoff',
  },
  'dispatcher-archived': {
    accepted: 'withdrawn',
    started: 'withdrawn',
    reported: '.',
    failed: '.',
    withdrawn: '.',
    'handed-off': '.',
  },
}

const cells = Object.entries(TABLE).flatMap(([event, row]) =>
  DISPATCH_STATES.map(state => ({
    event: event as DispatchEvent['kind'],
    state,
    cell: row[state],
  })),
)

describe('the table of the specification, cell by cell', () => {
  it('has a cell for every event in every state', () => {
    expect(cells).toHaveLength(8 * 6)
  })

  it.each(cells)('$event in $state: $cell', ({ event, state, cell }) => {
    const before = dispatchIn(state)
    const result = transition(before, EVENTS[event], T1)
    if (cell === '=') return expect(result).toEqual({ kind: 'recalled' })
    if (cell === '.') return expect(result).toEqual({ kind: 'unchanged' })
    if (cell.startsWith('!'))
      return expect(result).toEqual({ kind: 'refused', reason: cell.slice(1) })
    expect(result).toMatchObject({ kind: 'changed', next: { state: cell, changedAt: T1 } })
    expect(before.changedAt).toBe(T0)
  })
})

describe('what a change carries', () => {
  const next = (state: DispatchState, event: DispatchEvent, mode?: Dispatch['mode']) => {
    const result = transition(dispatchIn(state, mode), event, T1)
    if (result.kind !== 'changed') throw new Error(`expected a change, got ${result.kind}`)
    return result.next
  }

  it('a handoff is handed off when its session is created, and its outcome is due', () => {
    expect(next('accepted', EVENTS['session-created'], 'handoff')).toMatchObject({
      state: 'handed-off',
      delivery: PENDING,
    })
  })

  it('a started dispatch has no outcome to hand over yet', () => {
    expect(next('accepted', EVENTS['session-created'])).toMatchObject({ delivery: null })
  })

  it('a report is kept as it was handed back, and its delivery is pending', () => {
    expect(next('started', EVENTS.report)).toMatchObject({
      report: { text: 'another report', origin: 'report' },
      delivery: PENDING,
    })
  })

  it('a run that ends without a report makes its final reply the report', () => {
    expect(next('started', EVENTS['run-ended'])).toMatchObject({
      report: { text: 'the final reply', origin: 'final-reply' },
      delivery: PENDING,
    })
  })

  it('a failure carries its cause, from the session or from the run', () => {
    expect(next('accepted', EVENTS['session-failed'])).toMatchObject({
      failure: { cause: 'session-not-created', detail: 'no such definition' },
      report: null,
      delivery: PENDING,
    })
    expect(next('started', EVENTS['run-failed'])).toMatchObject({
      failure: { cause: 'run-failed', detail: 'the model refused' },
    })
    expect(next('started', EVENTS['run-cancelled'])).toMatchObject({
      failure: { cause: 'run-cancelled', detail: 'cancelled by the person' },
      interrupted: null,
    })
  })

  it('a withdrawal asks the run to stop only when a run was started', () => {
    expect(next('accepted', EVENTS.withdraw)).toMatchObject({ stop: 'not-needed', report: null })
    expect(next('started', EVENTS.withdraw)).toMatchObject({ stop: 'requested', delivery: PENDING })
    expect(next('started', EVENTS['dispatcher-archived'])).toMatchObject({ stop: 'requested' })
    expect(next('accepted', EVENTS['dispatcher-archived'])).toMatchObject({ stop: 'not-needed' })
  })
})

describe('a workflow stopped (C307, C308)', () => {
  const NONE = { done: [], stopped: [] }
  const ENDED = { done: ['take'], stopped: ['hold'] }
  const workflowIn = (state: DispatchState) => dispatchIn(state, 'workflow')
  const next = (state: DispatchState, event: DispatchEvent) => {
    const result = transition(workflowIn(state), event, T1)
    if (result.kind !== 'changed') throw new Error(`expected a change, got ${result.kind}`)
    return result.next
  }

  it.each([
    ['its dispatcher', { kind: 'withdraw', by: 'dispatcher' }, 'dispatcher'],
    ['a stop of its call', { kind: 'withdraw', by: 'call-stopped' }, 'call-stopped'],
    ['the archive of its dispatcher', { kind: 'dispatcher-archived' }, 'dispatcher-archived'],
    ['a cancel in its own session', { kind: 'run-cancelled', detail: 'cancelled' }, 'carrier'],
  ] as const)(
    'is withdrawn when %s stops its run, and its outcome waits for the run to settle',
    (_name, event, by) => {
      expect(next('started', event)).toMatchObject({
        state: 'withdrawn',
        stop: 'requested',
        failure: null,
        interrupted: { by, nodes: null },
        delivery: null,
      })
    },
  )

  it('has its outcome at once when it is stopped before its session was made', () => {
    expect(next('accepted', EVENTS.withdraw)).toMatchObject({
      stop: 'not-needed',
      interrupted: { by: 'dispatcher', nodes: NONE },
      delivery: PENDING,
    })
    expect(next('accepted', EVENTS['dispatcher-archived'])).toMatchObject({
      interrupted: { by: 'dispatcher-archived', nodes: NONE },
      delivery: PENDING,
    })
  })

  it('has its outcome when the stop is confirmed: the nodes the run ended on, and it is due', () => {
    const asked = next('started', EVENTS.withdraw)
    expect(stopConfirmed(asked, ENDED, T1)).toMatchObject({
      stop: 'confirmed',
      interrupted: { by: 'dispatcher', nodes: ENDED },
      delivery: PENDING,
      changedAt: T1,
    })
  })

  it('a confirmed or never asked stop is not confirmed again', () => {
    const asked = next('started', EVENTS.withdraw)
    const confirmed = stopConfirmed(asked, ENDED, T1)
    if (confirmed === null) throw new Error('confirmed')
    expect(stopConfirmed(confirmed, NONE, T1)).toBeNull()
    expect(stopConfirmed(workflowIn('started'), ENDED, T1)).toBeNull()
  })

  it('leaves any other withdrawn dispatch as it was, but for its stop', () => {
    const asked = transition(dispatchIn('started'), EVENTS.withdraw, T1)
    if (asked.kind !== 'changed') throw new Error('changed')
    expect(asked.next).toMatchObject({ interrupted: null, delivery: PENDING })
    expect(stopConfirmed(asked.next, ENDED, T1)).toMatchObject({
      stop: 'confirmed',
      interrupted: null,
      delivery: PENDING,
    })
  })

  it('the same report again is a recall, and another one is refused: at most one report', () => {
    const reported = dispatchIn('reported')
    expect(transition(reported, { kind: 'report', text: 'the first report' }, T1)).toEqual({
      kind: 'recalled',
    })
    expect(transition(reported, { kind: 'report', text: 'a second report' }, T1)).toEqual({
      kind: 'refused',
      reason: 'already-reported',
    })
  })

  it('no event changes the report once it is made', () => {
    const reported = dispatchIn('reported')
    for (const event of Object.values(EVENTS))
      expect(transition(reported, event, T1).kind, event.kind).not.toBe('changed')
  })

  it('no event makes a report after a withdrawal', () => {
    const withdrawn = dispatchIn('withdrawn')
    for (const event of Object.values(EVENTS))
      expect(transition(withdrawn, event, T1).kind, event.kind).not.toBe('changed')
  })
})

describe('a report held to the shape the dispatcher declared', () => {
  const SHAPE = {
    type: 'object',
    properties: { n: { type: 'integer' } },
    required: ['n'],
    additionalProperties: false,
  }
  const shaped = (state: DispatchState): Dispatch => ({ ...dispatchIn(state), shape: SHAPE })

  it('a report that fits is the report', () => {
    const result = transition(shaped('started'), { kind: 'report', text: '{"n": 2}' }, T1)
    expect(result).toMatchObject({ kind: 'changed', next: { state: 'reported' } })
  })

  it('a report that does not fit is refused, saying where, and the dispatch waits for another', () => {
    expect(transition(shaped('started'), { kind: 'report', text: '{"n": "two"}' }, T1)).toEqual({
      kind: 'refused',
      reason: 'unfit',
      detail: 'the report does not fit its schema: the value/n is not a whole number',
    })
    expect(transition(shaped('started'), { kind: 'report', text: 'two' }, T1)).toEqual({
      kind: 'refused',
      reason: 'unfit',
      detail: 'the report is not JSON',
    })
  })

  it('a final reply that fits is the report; one that does not fails the dispatch with its cause', () => {
    expect(
      transition(shaped('started'), { kind: 'run-ended', reply: '{"n": 3}' }, T1),
    ).toMatchObject({
      kind: 'changed',
      next: { state: 'reported', report: { origin: 'final-reply' } },
    })
    expect(transition(shaped('started'), { kind: 'run-ended', reply: 'done' }, T1)).toMatchObject({
      kind: 'changed',
      next: {
        state: 'failed',
        failure: { cause: 'report-unfit', detail: 'the report is not JSON' },
        delivery: PENDING,
      },
    })
  })

  it('cuts the cause of an unfit final reply to the detail a failure holds', () => {
    const reply = `{"${'k'.repeat(2100)}": 1}`
    const ended = transition(shaped('started'), { kind: 'run-ended', reply }, T1)
    if (ended.kind !== 'changed') throw new Error(`the dispatch did not change: ${ended.kind}`)
    expect(ended.next.failure?.cause).toBe('report-unfit')
    expect(ended.next.failure?.detail).toHaveLength(2000)
  })

  it('a refusal with nothing to add says only its reason', () => {
    expect(transition(dispatchIn('accepted'), { kind: 'report', text: 'two' }, T1)).toStrictEqual({
      kind: 'refused',
      reason: 'not-started',
    })
  })

  it('without a shape any text is the report', () => {
    expect(transition(dispatchIn('started'), { kind: 'report', text: 'two' }, T1)).toMatchObject({
      kind: 'changed',
      next: { state: 'reported' },
    })
  })
})
