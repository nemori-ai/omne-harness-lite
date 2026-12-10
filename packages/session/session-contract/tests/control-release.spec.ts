import { describe, expect, it } from 'vitest'
import type { AttemptId, ControlProgress, RunId, SessionOperationId } from '../src/index.ts'
import { executionStanding, releasedControls } from '../src/control-release.ts'

const E = 'execution-a'
const RUN = 'run-1' as RunId
const OTHER_RUN = 'run-2' as RunId
const A1 = 'attempt-1' as AttemptId
const A9 = 'attempt-9' as AttemptId
const model = (call: string) => ({ kind: 'model', call }) as const
const tool = (call: string) => ({ kind: 'tool', call }) as const

type Producer = ReturnType<typeof model> | ReturnType<typeof tool>
const record = (consumption: string, producer: Producer, attempt: AttemptId = A1) => ({
  consumption,
  registration: {
    kind: 'associated',
    binding: { producer, initiatingAttempt: attempt },
    purpose: producer.kind === 'model' ? 'main' : 'action',
  },
})
const intent = (consumption: string, attempt: AttemptId = A1) => ({
  consumption,
  registration: { kind: 'tool-intent', initiatingAttempt: attempt, purpose: 'action' },
})
const consumed = (id: string, producer: Producer) => ({ id, binding: { producer }, results: [] })

const cancel = (part: Partial<ControlProgress> = {}): ControlProgress => ({
  operation: 'sop_cancel' as SessionOperationId,
  target: { kind: 'run', run: RUN },
  intent: { kind: 'control', value: { kind: 'cancel-run', run: RUN, urgency: 'graceful' } },
  state: 'propagating',
  pending: [],
  ...part,
})

const ATTEMPTS = [{ run: RUN, attempt: A1, execution: E }] as never
const snapshot = (part: Record<string, unknown>) =>
  ({ controls: [], callRegistrations: [], consumptions: [], ...part }) as never
const released = (part: Record<string, unknown>) => releasedControls(snapshot(part), RUN, ATTEMPTS)

describe('what the events of an execution can still bring', () => {
  const boundary = (readThrough: string, ended: string | null) => ({
    execution: E,
    readThrough,
    ended: ended === null ? null : { sequence: ended, source: {} },
  })
  const index = (part: Record<string, unknown>) =>
    ({ executions: [], settled: [], ...part }) as never

  it('nothing once its record was swept: only a settled record is', () => {
    expect(executionStanding(index({ settled: [{ run: RUN, execution: E }] }), E)).toBe('read-out')
  })

  it('nothing once it ended and Session read through its end', () => {
    expect(executionStanding(index({ executions: [boundary('9', '9')] }), E)).toBe('read-out')
  })

  it.each([
    ['it has not ended', boundary('9', null)],
    ['its end is not read yet', boundary('8', '9')],
  ])('something while %s', (_, held) => {
    expect(executionStanding(index({ executions: [held] }), E)).toBe('open')
  })

  it('is not known where the index does not cover it, or there is no index', () => {
    expect(executionStanding(index({}), E)).toBe('unknown')
    expect(executionStanding(undefined, E)).toBe('unknown')
  })
})

describe('controls after the execution that would answer them has ended', () => {
  it('a cancel of its Run that still awaits a call of it is reconciled: no stop of that call can be recorded any more', () => {
    const call = model('mcall-2')
    const control = cancel({ pending: [call] })
    expect(
      released({
        controls: [control],
        callRegistrations: [record('c-2', call)],
        consumptions: [consumed('c-2', call)],
      }),
    ).toEqual([{ ...control, pending: [], state: 'reconciled' }])
  })

  it('a cancel of its Run with nothing awaited is reconciled too: the Agent can no longer establish it', () => {
    const control = cancel({ pendingUnassociatedWaiting: [] })
    expect(released({ controls: [control] })).toEqual([{ ...control, state: 'reconciled' }])
  })

  it('releases an intent that waited unassociated under one of its attempts', () => {
    const wait = { consumption: 'c-3', position: 'p-3' }
    const control = cancel({ pendingUnassociatedWaiting: [wait as never] })
    expect(released({ controls: [control], callRegistrations: [intent('c-3')] })).toEqual([
      { ...control, pendingUnassociatedWaiting: [], state: 'reconciled' },
    ])
  })

  it('keeps a call that went to the background: Session holds it, and its result still comes', () => {
    const call = tool('tcall-1')
    const control = cancel({
      operation: 'sop_archive' as SessionOperationId,
      target: { kind: 'session' },
      intent: { kind: 'control', value: { kind: 'archive' } } as never,
      pending: [call],
    })
    expect(
      released({
        controls: [control],
        callRegistrations: [record('c-1', call)],
        consumptions: [consumed('c-1', call)],
        backgroundPlaceholders: ['c-1'],
      }),
    ).toEqual([])
  })

  it('keeps what a control awaits of another execution, and does not reconcile a control of another Run', () => {
    const mine = model('mcall-2')
    const theirs = model('mcall-7')
    const other = cancel({
      target: { kind: 'run', run: OTHER_RUN },
      intent: { kind: 'control', value: { kind: 'cancel-run', run: OTHER_RUN, urgency: 'force' } },
      pending: [mine, theirs],
    })
    const idle = cancel({
      operation: 'sop_other' as SessionOperationId,
      target: { kind: 'run', run: OTHER_RUN },
    })
    expect(
      released({
        controls: [other, idle],
        callRegistrations: [record('c-2', mine), record('c-7', theirs, A9)],
        consumptions: [consumed('c-2', mine), consumed('c-7', theirs)],
      }),
    ).toEqual([{ ...other, pending: [theirs] }])
  })

  it('a stop of one call of it is reconciled with that call', () => {
    const call = tool('tcall-4')
    const stop: ControlProgress = {
      operation: 'sop_stop' as SessionOperationId,
      target: { kind: 'producer', producer: call },
      intent: { kind: 'control', value: { kind: 'stop-call', producer: call } } as never,
      state: 'propagating',
      pending: [call],
    }
    expect(
      released({
        controls: [stop],
        callRegistrations: [record('c-4', call)],
        consumptions: [consumed('c-4', call)],
      }),
    ).toEqual([{ ...stop, pending: [], state: 'reconciled' }])
  })

  it('leaves a reconciled control and a control nothing of which changes alone', () => {
    const done = cancel({ state: 'reconciled' })
    expect(released({ controls: [done] })).toEqual([])
  })
})
