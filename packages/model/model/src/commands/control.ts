// The consumer's hold on a call it admitted: reading it as its controller, and asking it to stop.
// The producer's half: what became of that ask, recorded so the call says whether the upstream was told.
import type { CallState, ControlState, Settlement, Termination } from '@omne-harness/model-contract'
import type { ModelCommands } from '@omne-harness/model-contract/provider'
import type { BoundCommandAccess } from './initial.ts'
import { authFailure, expected, missingReceipt, requestedControl } from './judge.ts'
import { bump, type ModelCommandCore } from './state.ts'
import { invalid } from './value.ts'

/** The state of a call once it has settled: the settlement, and what the upstream did if it was asked to stop. */
export function settledState(
  state: CallState,
  settlement: Settlement,
  termination: Termination,
): CallState {
  const control = state.control
  if (
    control.kind !== 'requested' ||
    control.propagation === 'pending' ||
    control.upstream !== 'unknown'
  )
    return { ...state, phase: 'settled', settlement }
  const upstream =
    termination.kind === 'completed'
      ? 'completed'
      : termination.kind === 'interrupted'
        ? 'stopped'
        : 'unknown'
  return { ...state, phase: 'settled', settlement, control: { ...control, upstream } }
}

export function controlCommands<P>(
  core: ModelCommandCore<P>,
  bound?: BoundCommandAccess<P>,
): Pick<ModelCommands<P>, 'loadControl' | 'control' | 'recordPropagation'> {
  return {
    loadControl: input =>
      core.runRead(input, () =>
        core.read(input, 'control', call => ({
          ok: { state: structuredClone(call.state), request: structuredClone(call.request) },
        })),
      ),
    control: input =>
      core.runWrite(input, () =>
        core.write({
          input,
          method: 'control',
          fields: { call: input.call, intent: input.intent },
          check: call => authFailure(core.authorize(input, 'control', call, input.call)),
          apply: draft => {
            const call = draft.call
            if (!call) return { failure: invalid('call', 'not-found') }
            const requested = requestedControl(input)
            if (requested === null) return { failure: invalid('intent', 'unknown') }
            if (call.state.control.kind === 'none') {
              call.state = { ...call.state, control: requested }
              bump(call)
            }
            return {
              ok: { value: structuredClone(call.state.control), receipt: { kind: 'control' } },
            }
          },
          replay: call => (call ? { ok: structuredClone(call.state.control) } : missingReceipt()),
        }),
      ),
    recordPropagation: input =>
      core.runWrite(input, () =>
        core.write<ControlState>({
          input,
          method: 'recordPropagation',
          fields: {
            instance: input.instance,
            generation: input.generation,
            expected: input.expected,
            propagation: input.propagation,
          },
          check: call => core.execution(input, call, bound),
          apply: draft => {
            const call = draft.call
            if (!call) return { failure: invalid('call', 'not-found') }
            const conflict = expected(call, input.expected, input.operation)
            if (conflict) return { failure: conflict }
            const control = call.state.control
            if (control.kind !== 'requested')
              return { failure: invalid('control', 'not-requested') }
            if (call.state.phase !== 'settled' && control.propagation === 'pending') {
              call.state = {
                ...call.state,
                control: { ...control, propagation: input.propagation },
              }
              bump(call)
            }
            return {
              ok: { value: structuredClone(call.state.control), receipt: { kind: 'control' } },
            }
          },
          replay: call =>
            call === undefined || call.state.control.kind !== 'requested'
              ? missingReceipt()
              : { ok: structuredClone(call.state.control) },
        }),
      ),
  }
}
