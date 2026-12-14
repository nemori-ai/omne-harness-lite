import type { ContentBlock } from '@omne-harness/content-block'
import type { LoopRecordRead } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { LoopDrive } from './drive.ts'
import { modelPosition } from './model-call.ts'

/** What call `call` asks the selection port for the model of the main purpose; a node may name the route. */
export async function mainAsking<P, B extends ContentBlock>(
  host: LoopDrive<P, B>,
  read: LoopRecordRead,
  call: number,
  route?: string,
) {
  const advance = host.authority
  const conditions = await host.deps.conditions.read({ ...host.access, advance, previous: null })
  if ('failure' in conditions) return fail(conditions.failure)
  return succeed({
    ...host.access,
    ...(route === undefined ? {} : { route }),
    advance,
    purpose: 'main' as const,
    position: modelPosition(host.execution, call),
    history: read.history,
    conditions: conditions.ok,
    alterations: [],
  })
}
