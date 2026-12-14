import type { ContentBlock } from '@omne-harness/content-block'
import type { Failure, LoopRecordRead } from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { LoopDrive } from './drive.ts'
import { modelPosition } from './model-call.ts'

const unrepresented = (block: ContentBlock): boolean =>
  'ref' in block && block.visibility.toModel && block.snapshot === undefined

/**
 * The content of a tool result as it goes into history: a medium the model that reads it next does not take as it
 * is gets its representation first. That model is chosen as a model step chooses it, only when a block lacks one.
 */
export async function adoptedContent<P, B extends ContentBlock>(
  host: LoopDrive<P, B>,
  read: LoopRecordRead,
  call: number,
  content: readonly ContentBlock[],
): Promise<Outcome<readonly ContentBlock[], Failure>> {
  const port = host.deps.representations
  if (port === undefined || !content.some(unrepresented)) return succeed(content)
  const advance = host.authority
  const conditions = await host.deps.conditions.read({ ...host.access, advance, previous: null })
  if ('failure' in conditions) return conditions
  const selected = await host.deps.selection.select({
    ...host.access,
    advance,
    scope: host.scope,
    purpose: 'main',
    position: modelPosition(host.execution, call),
    history: read.history,
    conditions: conditions.ok,
    alterations: [],
  })
  if ('failure' in selected) return selected
  const { input, fileTypes = [] } = selected.ok.resolution.profile.definition
  return port.prepare({
    ...host.access,
    blocks: content,
    capability: { input, fileTypes },
    signal: host.signal,
  })
}
