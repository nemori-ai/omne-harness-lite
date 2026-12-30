import type { ContentBlock } from '@omne-harness/content-block'
import type { Failure, LoopRecordRead, ModelSelection } from '@omne-harness/agent-contract'
import type { ConversationRequest } from '@omne-harness/model-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { LoopDrive } from './drive.ts'
import { modelPosition } from './model-call.ts'

type Asking<P> = Omit<Parameters<ModelSelection<P>['select']>[0], 'scope'>

/** What call `call` asks the selection port for the model of the main purpose; a node may set what the request takes. */
export async function mainAsking<P, B extends ContentBlock>(
  host: LoopDrive<P, B>,
  read: LoopRecordRead,
  call: number,
  asked?: ConversationRequest,
): Promise<Outcome<Asking<P>, Failure>> {
  const advance = host.authority
  const conditions = await host.deps.conditions.read({ ...host.access, advance, previous: null })
  if ('failure' in conditions) return fail(conditions.failure)
  return succeed({
    ...host.access,
    ...(asked === undefined ? {} : { asked }),
    advance,
    purpose: 'main' as const,
    position: modelPosition(host.execution, call),
    history: read.history,
    conditions: conditions.ok,
    alterations: [],
  })
}
