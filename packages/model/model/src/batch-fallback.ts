import type { Reply, Termination } from '@omne-harness/model-contract'
import type {
  ExecutionRef,
  ModelCommands,
  ModelDriveInput,
} from '@omne-harness/model-contract/provider'
import { newDispatch, newOperation } from './receive.ts'

type Prepare<P> = Parameters<ModelCommands<P>['prepareDispatch']>[0]
type Ended<P> = Readonly<{
  claim: ModelDriveInput<P>
  execution: ExecutionRef
  termination: Termination
}>

// The normal dispatch after a batch given up: refused, failed, past its time, or sent with no answer. It is no retry, so
// the policy is not asked; null when the call goes on otherwise.
export async function normalDispatch<P>(
  commands: Pick<ModelCommands<P>, 'loadRecovery' | 'dispatches'>,
  ended: Ended<P>,
): Reply<Prepare<P> | null> {
  if (ended.termination.kind !== 'failed') return { ok: null }
  const recovery = await commands.loadRecovery(ended.claim)
  if ('failure' in recovery) return recovery
  const { request, state } = recovery.ok
  if (request.kind !== 'llm' || request.batchFirst === undefined) return { ok: null }
  if (state.phase === 'settled' || state.control.kind !== 'none') return { ok: null }
  const records = await commands.dispatches(ended.claim)
  if ('failure' in records) return records
  if (records.ok.at(-1)?.batch !== true) return { ok: null }
  return {
    ok: {
      ...ended.execution,
      expected: state.revision,
      operation: newOperation(),
      dispatch: newDispatch(),
      supplier: structuredClone(request.suppliers[0]),
      policyDecision: null,
    },
  }
}
