import { randomUUID } from 'node:crypto'
import { decodeDispatchId, type Reply, type Termination } from '@omne-harness/model-contract'
import type {
  ExecutionRef,
  ModelCommands,
  ModelDriveInput,
} from '@omne-harness/model-contract/provider'
import { newOperation } from './receive.ts'

type Prepare<P> = Parameters<ModelCommands<P>['prepareDispatch']>[0]
type Ended<P> = Readonly<{
  claim: ModelDriveInput<P>
  execution: ExecutionRef
  termination: Termination
}>

/**
 * The normal dispatch that follows a batch dispatch given up: refused, failed, past its time, or
 * sent with no answer. It is no retry: the policy is not asked. Null when the call goes on otherwise.
 */
export function createBatchFallback<P>(
  commands: Pick<ModelCommands<P>, 'loadRecovery' | 'dispatches'>,
) {
  return async function normalDispatch(ended: Ended<P>): Reply<Prepare<P> | null> {
    if (ended.termination.kind !== 'failed') return { ok: null }
    const recovery = await commands.loadRecovery(ended.claim)
    if ('failure' in recovery) return recovery
    const { request, state } = recovery.ok
    if (request.kind !== 'llm' || request.batchFirst === undefined) return { ok: null }
    if (state.phase === 'settled' || state.control.kind !== 'none') return { ok: null }
    const records = await commands.dispatches(ended.claim)
    if ('failure' in records) return records
    if (records.ok.at(-1)?.batch !== true) return { ok: null }
    const dispatch = decodeDispatchId(`mdisp_${randomUUID()}`)
    if ('failure' in dispatch) throw new Error('invalid generated Model dispatch')
    return {
      ok: {
        ...ended.execution,
        expected: state.revision,
        operation: newOperation(),
        dispatch: dispatch.ok,
        supplier: structuredClone(request.suppliers[0]),
        policyDecision: null,
      },
    }
  }
}
