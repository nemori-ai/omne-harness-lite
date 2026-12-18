import { judgeContentBlock } from '@omne-harness/content-block'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import type { ToolResult } from '@omne-harness/tool-contract'
import type { FilesAuthorEnvironment } from './environment.ts'
import { confirmation } from './text.ts'

const TYPES: Readonly<Record<string, string>> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  html: 'text/html',
  htm: 'text/html',
  csv: 'text/csv',
  json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
}
/** How much one read of a publish asks for: the file goes to media a page at a time. */
export const PUBLISH_PAGE_BYTES = 4 * 1024 * 1024
const VISIBLE = { toHuman: true, toModel: true }

const linkSegment = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/gu,
    character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )

function block(value: unknown): ToolMessageContentBlock {
  const judged = judgeContentBlock(value)
  if ('rejected' in judged) throw new TypeError(`Invalid published file block: ${judged.rejected}`)
  if (judged.ok.kind !== 'text' && !('ref' in judged.ok))
    throw new TypeError('Published file must be text or a reference')
  return judged.ok
}

/** A delivery that did not happen: the call fails with this reason. */
export type PublishRefusal = Readonly<{ refused: string }>

export async function publishFile(
  path: string,
  header: string,
  environment: Pick<FilesAuthorEnvironment, 'files' | 'media'>,
  maxBytes: number,
  command: 'publish' | 'preview' = 'publish',
): Promise<ToolResult<ToolMessageContentBlock> | PublishRefusal> {
  const content: ToolMessageContentBlock[] = []
  const result = (text: string) => ({
    content: [
      block({ kind: 'text', id: `Files.${command}.text`, visibility: VISIBLE, text }),
      ...content,
    ],
    data: { kind: 'none' } as const,
    original: { kind: 'none' } as const,
    attachments: [],
  })
  const name = path.split(/[/\\]/u).at(-1) ?? ''
  if (!name || Array.from(name).some(character => character.charCodeAt(0) < 32))
    return { refused: `rejected reason=invalid ${header} the file name is not publishable` }
  const { files } = environment
  const stat = await files.stat({ path })
  if (stat.kind !== 'done') return { refused: confirmation(stat, () => '') }
  const { sizeBytes: size, version } = stat.value
  if (size > maxBytes)
    return {
      refused: `rejected reason=over-budget ${header} the file is larger than ${maxBytes} bytes`,
    }
  // What stopped the pages, when they stopped: a read that failed, or a file that changed meanwhile.
  const pagesStopped: { why: string | null } = { why: null }
  const changed = `rejected reason=conflict ${header} the file changed while it was published; publish it again`
  const stop = (why: string): never => {
    pagesStopped.why = why
    throw new Error(why)
  }
  async function* pages(): AsyncIterable<Uint8Array> {
    for (let offset = 0; offset < size;) {
      const limitBytes = Math.min(PUBLISH_PAGE_BYTES, size - offset)
      const read = await files.read({ path, offsetBytes: offset, limitBytes })
      if (read.kind !== 'done') stop(confirmation(read, () => ''))
      else if (read.value.version !== version || read.value.bytes.byteLength === 0) stop(changed)
      else {
        offset += read.value.bytes.byteLength
        if (offset > size) stop(changed)
        yield read.value.bytes
      }
    }
    const again = await files.stat({ path })
    if (again.kind !== 'done') stop(confirmation(again, () => ''))
    else if (again.value.version !== version || again.value.sizeBytes !== size) stop(changed)
  }
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  const stored = await environment.media.put({
    mediaType: TYPES[extension] ?? 'application/octet-stream',
    bytes: pages(),
    declaredBytes: size,
  })
  if (pagesStopped.why !== null) return { refused: pagesStopped.why }
  if ('failure' in stored) {
    const failure = stored.failure
    const said = `${header} the file was not confirmed stored: ${failure.reason}`
    if (failure.kind === 'unknown') return result(`unknown ${said}`)
    const status =
      failure.kind === 'unavailable' ? 'unavailable' : `rejected reason=${failure.kind}`
    return { refused: `${status} ${said}` }
  }
  const { ref, facts } = stored.ok
  content.push(
    block({
      kind: 'file',
      id: `Files.${command}.file`,
      visibility: { toHuman: true, toModel: false },
      ref,
      name,
      ...(command === 'preview' ? { presentation: 'preview' } : {}),
      transcript: null,
      facts,
    }),
  )
  const href = `#omne-file/${linkSegment(ref.digest)}/${linkSegment(name)}`
  const label = name.replace(/[\\[\]]/gu, '\\$&')
  const requested = command === 'preview' ? '\nRequested preview in the current session.' : ''
  return result(
    `done Files ${command} ${header} version=${JSON.stringify(version)} bytes=${ref.bytes}${requested}\n[${label}](${href})`,
  )
}
