import type { ContentBlock } from '@omne-harness/content-block'
import type { Failure, LoopRecordRead } from '@omne-harness/agent-contract'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { LoopDrive } from './drive.ts'
import { mainAsking } from './main-selection.ts'

const unrepresented = (block: ContentBlock): boolean =>
  'ref' in block && block.visibility.toModel && block.snapshot === undefined

/** A tool result as it goes into history: media the model chosen now does not take as they are get representations. */
export async function adoptedContent<P, B extends ContentBlock>(
  host: LoopDrive<P, B>,
  read: LoopRecordRead,
  call: number,
  content: readonly ContentBlock[],
): Promise<Outcome<readonly ContentBlock[], Failure>> {
  const port = host.deps.representations
  if (port === undefined || !content.some(unrepresented)) return succeed(content)
  const asking = await mainAsking(host, read, call)
  if ('failure' in asking) return asking
  const selected = await host.deps.selection.select({ ...asking.ok, scope: host.scope })
  if ('failure' in selected) return selected
  const { input, fileTypes = [] } = selected.ok.resolution.profile.definition
  return port.prepare({
    ...host.access,
    blocks: content,
    capability: { input, fileTypes },
    signal: host.signal,
  })
}
