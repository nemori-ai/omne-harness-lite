import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import type { MediaReaderBinding, ToolDeclaration } from '@omne-harness/model-contract'

export function isVideoReference(reference: ContentReference): boolean {
  return reference.mediaType.startsWith('video/')
}

export function videoOfBlock(block: ContentBlock): ContentReference | null {
  return block.kind === 'file' && 'ref' in block && isVideoReference(block.ref) ? block.ref : null
}

/** The command that reads a medium, when this request declares its tool. */
export function declaredReader(
  reader: MediaReaderBinding | null | undefined,
  tools: readonly Pick<ToolDeclaration, 'name'>[],
): MediaReaderBinding | null {
  if (reader === null || reader === undefined) return null
  return tools.some(tool => tool.name === reader.tool) ? reader : null
}

/** What an interface with no native video item reads where a video is: how to watch it. */
export function videoHandle(reader: MediaReaderBinding): string {
  return `A video is here. Watch it with ${reader.tool} ${reader.command} and the content reference written after this: without start_seconds it answers the length, size and whether it has sound; with start_seconds and end_seconds it gives the frames and the sound of that part.`
}
