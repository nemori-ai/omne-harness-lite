import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import type { ToolDeclaration } from '@omne-harness/model-contract'

export function isVideoReference(reference: ContentReference): boolean {
  return reference.mediaType.startsWith('video/')
}

export function videoOfBlock(block: ContentBlock): ContentReference | null {
  return block.kind === 'file' && 'ref' in block && isVideoReference(block.ref) ? block.ref : null
}

/** The tool that reads a video, when this request declares it. */
export function declaredReader(
  reader: string | null | undefined,
  tools: readonly Pick<ToolDeclaration, 'name'>[],
): string | null {
  if (reader === null || reader === undefined) return null
  return tools.some(tool => tool.name === reader) ? reader : null
}

/** What an interface with no native video item reads where a video is: how to watch it. */
export function videoHandle(reader: string): string {
  return `A video is here. You watch it by reading it: call the tool ${reader} with the command metadata first, then read the intervals you need, naming the content reference written after this.`
}
