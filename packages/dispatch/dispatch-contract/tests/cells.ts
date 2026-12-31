import type {
  Dispatch,
  DispatchId,
  DispatchState,
  Instant,
  SessionRef,
  TenantId,
} from '@omne-harness/dispatch-contract'

export const T0 = '2026-11-20T00:00:00.000Z' as Instant
export const AT = '2026-11-20T00:00:01.000Z' as Instant
export const PENDING = { kind: 'pending' }

/** A dispatch as the registry holds it in each state, with the facts that state carries. */
export function dispatchIn(state: DispatchState, mode: Dispatch['mode'] = 'delegate'): Dispatch {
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
    call: 'call-1',
    mode: state === 'handed-off' ? 'handoff' : mode,
    agent: 'helper',
    name: null,
    instruction: 'look into it',
    expectation: null,
    shape: null,
    context: null,
    place: null,
    isolation: null,
    allow: [],
    session: 'session-child' as SessionRef,
    state,
    report: null,
    failure: null,
    landing: null,
    stop: null,
    delivery: null,
    notice: null,
    isInnerStep: false,
    loop: null,
    model: null,
    interrupted: null,
    callId: null,
    acceptedAt: T0,
    changedAt: T0,
    ...carried,
  }
}
