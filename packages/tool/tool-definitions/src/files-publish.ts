import { judgeContentBlock } from '@omne-harness/content-block'
import { storedTypeOf } from '@omne-harness/file-kind'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import type { ToolResult } from '@omne-harness/tool-contract'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import type { FilesAuthorEnvironment } from './environment.ts'
import { comparedWithBase, uncompared, wholeFile, type Origin, type Told } from './files-compare.ts'
import { fileFailure, namedPath, type FileAsk } from './files-failures.ts'
import { storeFailure } from './media-failures.ts'
import type { Failed } from './program-side.ts'

/** How much one read of a publish asks for: the file goes to media a page at a time. */
export const PUBLISH_PAGE_BYTES = 4 * 1024 * 1024
const VISIBLE = { toHuman: true, toModel: true }

const linkSegment = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/gu,
    character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )

const closed = (why: string, instead: string): Failed => ({
  failure: { kind: 'closed', why, instead },
})

function block(value: unknown): ToolMessageContentBlock {
  const judged = judgeContentBlock(value)
  if ('rejected' in judged) throw new TypeError(`Invalid published file block: ${judged.rejected}`)
  if (judged.ok.kind !== 'text' && !('ref' in judged.ok))
    throw new TypeError('Published file must be text or a reference')
  return judged.ok
}

const unchecked = (why: string): Told => ({
  text: [`Not compared with any base: ${why}. Nobody checked what else changed.`],
  brief: '没有比成',
})
const NOT_NOW = unchecked('what compares such files is away now')
const TOO_LARGE = unchecked('it is larger than what is compared')

export type Publishing = Readonly<{
  ask: FileAsk
  header: string
  media: FilesAuthorEnvironment['media']
  maxBytes: number
  command: 'publish' | 'preview'
  origin: Origin
  comparers: FilesAuthorEnvironment['comparers']
  signal: AbortSignal
  now(): number
}>

type Found = Readonly<{ said: string; size: number; version: string; extension: string }>

/** What is told of a file against its base, and the bytes that were compared: those are handed over. */
async function comparedFirst(
  { ask, media, origin, comparers, signal, now }: Publishing,
  { said, size, version, extension }: Found,
): Promise<Readonly<{ told: Told; held?: Uint8Array }> | Failed> {
  const lent = comparers?.borrow(extension) ?? 'none'
  if (lent === 'none') return { told: uncompared(origin, extension) }
  if (lent === 'absent') return { told: NOT_NOW }
  const held = size > lent.maxBytes ? 'too-large' : await wholeFile(ask, lent.maxBytes, version)
  if (held === 'too-large') return { told: TOO_LARGE }
  if (!(held instanceof Uint8Array)) return held
  const told = await comparedWithBase(held, lent, { ask, said, origin, media, signal, now })
  return 'failure' in told ? told : { told, held }
}

/** A file in pages, all of one state of it, and why they stopped when they did. */
function pagesOf(
  ask: FileAsk,
  { size, version, said }: Omit<Found, 'extension'>,
): Readonly<{ pages(): AsyncIterable<Uint8Array>; stopped(): CallFailure | null }> {
  const { files, path } = ask
  const pagesStopped: { why: CallFailure | null } = { why: null }
  const changed: CallFailure = {
    kind: 'busy',
    why: `${said} changed while it was read`,
    again: 'now',
  }
  const stop = (why: CallFailure): never => {
    pagesStopped.why = why
    throw new Error(why.kind)
  }
  async function* pages(): AsyncIterable<Uint8Array> {
    for (let offset = 0; offset < size;) {
      const limitBytes = Math.min(PUBLISH_PAGE_BYTES, size - offset)
      const read = await files.read({ path, offsetBytes: offset, limitBytes })
      if (read.kind !== 'done') stop(await fileFailure(read, ask))
      else if (read.value.version !== version || read.value.bytes.byteLength === 0) stop(changed)
      else {
        offset += read.value.bytes.byteLength
        if (offset > size) stop(changed)
        yield read.value.bytes
      }
    }
    const again = await files.stat({ path })
    if (again.kind !== 'done') stop(await fileFailure(again, ask))
    else if (again.value.version !== version || again.value.sizeBytes !== size) stop(changed)
  }
  return { pages, stopped: () => pagesStopped.why }
}

export async function publishFile(
  publishing: Publishing,
): Promise<ToolResult<ToolMessageContentBlock> | Failed> {
  const { ask, header, media, maxBytes, command } = publishing
  const { files, path } = ask
  const said = namedPath(path, ask.directory)
  const content: ToolMessageContentBlock[] = []
  const result = (text: string, brief: string | undefined) => ({
    content: [
      block({ kind: 'text', id: `Files.${command}.text`, visibility: VISIBLE, text }),
      ...content,
    ],
    data: { kind: 'none' } as const,
    original: { kind: 'none' } as const,
    attachments: [],
    ...(brief === undefined ? {} : { brief }),
  })
  const name = path.split(/[/\\]/u).at(-1) ?? ''
  if (!name || Array.from(name).some(character => character.charCodeAt(0) < 32))
    return closed(`${said} names no file that can be handed over`, 'give the path of one file')
  const stat = await files.stat({ path })
  if (stat.kind !== 'done') return { failure: await fileFailure(stat, ask) }
  const { sizeBytes: size, version, type } = stat.value
  if (type !== 'file')
    return closed(
      `${said} is not a file`,
      'publish the files one by one; with Shell among your tools, pack the folder into one file first',
    )
  if (size > maxBytes)
    return closed(
      `${said} is ${String(size)} bytes, and at most ${String(maxBytes)} can be handed over`,
      'publish something smaller; with Shell among your tools, compress or split it first',
    )
  const sent = pagesOf(ask, { size, version, said })
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  const compared = await comparedFirst(publishing, { said, size, version, extension })
  if ('failure' in compared) return compared
  const { told, held } = compared
  const stored = await media.put({
    mediaType: storedTypeOf(extension) ?? 'application/octet-stream',
    bytes: held ?? sent.pages(),
    declaredBytes: held?.byteLength ?? size,
  })
  const why = sent.stopped()
  if (why !== null) return { failure: why }
  if ('failure' in stored) return { failure: storeFailure(stored.failure, said) }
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
    `done Files ${command} ${header} version=${JSON.stringify(version)} bytes=${ref.bytes}${requested}${told.text.map(line => `\n${line}`).join('')}\n[${label}](${href})`,
    told.brief,
  )
}
