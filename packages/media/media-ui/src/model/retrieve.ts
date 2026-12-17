import type { TenantId } from '@omne-harness/public-contract'
import { readWhole, type MediaClient, type Reference } from './upload.ts'

/** Where the host writes a file a page at a time; each step throws with its reason when it fails. */
export type SaveSink = Readonly<{
  write(part: Uint8Array): Promise<void>
  /** Ends the write: the digest of every byte written, as `sha256:<hex>`. */
  digest(): Promise<string>
  /** Puts the written file where the person chose. */
  keep(): Promise<void>
  /** Removes what was written. */
  discard(): Promise<void>
}>
/** Asks the person where to save a file; null when they cancelled. */
export type SaveFile = (
  input: Readonly<{ name: string; mediaType: string; bytes: number }>,
) => Promise<SaveSink | null>

/** What a client reads whole for a preview or a player, by default. */
export const PREVIEW_MAX_BYTES = 64 * 1024 * 1024

export type Retrieved =
  | Readonly<{ kind: 'saved' }>
  | Readonly<{ kind: 'downloaded'; url: string; name: string }>
  | Readonly<{ kind: 'cancelled' }>
  | Readonly<{ kind: 'failed'; reason: string; again: boolean }>

export type RetrieveInput = Readonly<{
  client: MediaClient
  tenant: TenantId
  ref: Reference
  name: string
  /** The host's way to write a file page by page; absent, a file within `wholeMaxBytes` is read whole. */
  save: SaveFile | undefined
  wholeMaxBytes: number
  progress: (written: number) => void
}>

const PAGE_BYTES = 262_144
const NOT_SENT = { outcome: 'not-sent' } as const
const MISMATCH = '取回的内容与交付的版本对不上'
const failed = (reason: string, again = true): Retrieved => ({ kind: 'failed', reason, again })
const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  const [unit, size] =
    bytes < 1024 ** 2 ? ['KB', 1024] : bytes < 1024 ** 3 ? ['MB', 1024 ** 2] : ['GB', 1024 ** 3]
  return `${(bytes / size).toFixed(1)} ${unit}`
}

/** Writes the original page by page; whatever stops it removes what was written. */
async function streamed(input: RetrieveInput, sink: SaveSink, size: number): Promise<Retrieved> {
  const { client, tenant, ref } = input
  const given = async (answer: Retrieved) => {
    await sink.discard().catch(() => undefined)
    return answer
  }
  let written = 0
  for (let offset: number | null = 0; offset !== null;) {
    const at: number = offset
    const page = await client['read-media-page']({
      tenant,
      ref,
      offset: at,
      limit: PAGE_BYTES,
    }).catch(() => NOT_SENT)
    if (page.outcome === 'not-sent') return given(failed('连不上服务，没有取完'))
    if (page.outcome === 'not-found') return given(failed('这份内容不在了', false))
    if (page.outcome !== 'succeeded') return given(failed('服务端没有给出内容'))
    if (page.body.part.byteLength === 0 && page.body.next !== null)
      return given(failed('服务端没有给出内容'))
    try {
      await sink.write(page.body.part)
    } catch (error) {
      return given(failed(`写不进本机：${reasonOf(error)}`))
    }
    written += page.body.part.byteLength
    input.progress(written)
    offset = page.body.next
  }
  if (written !== size) return given(failed(MISMATCH))
  let digest: string
  try {
    digest = await sink.digest()
  } catch (error) {
    return given(failed(`写不进本机：${reasonOf(error)}`))
  }
  if (digest !== ref.digest) return given(failed(MISMATCH))
  try {
    await sink.keep()
  } catch (error) {
    return given(failed(`存不到选好的位置：${reasonOf(error)}`))
  }
  return { kind: 'saved' }
}

/** Retrieves the original of a delivered file to where the person chooses, page by page when the host can. */
export async function retrieveMedium(input: RetrieveInput): Promise<Retrieved> {
  const { ref } = input
  const size = Number(ref.bytes)
  if (input.save !== undefined) {
    let sink: SaveSink | null
    try {
      sink = await input.save({ name: input.name, mediaType: ref.mediaType, bytes: size })
    } catch (error) {
      return failed(`没法在本机建这个文件：${reasonOf(error)}`)
    }
    return sink === null ? { kind: 'cancelled' } : streamed(input, sink, size)
  }
  if (size > input.wholeMaxBytes)
    return failed(
      `这个文件有 ${sizeWords(size)}，这个客户端只能取回 ${sizeWords(input.wholeMaxBytes)} 以内的文件`,
      false,
    )
  const read = await readWhole({ client: input.client, tenant: input.tenant, ref, target: null })
  if (read.kind === 'unreadable') return failed(read.reason)
  input.progress(read.bytes.byteLength)
  const url = URL.createObjectURL(new Blob([new Uint8Array(read.bytes)], { type: read.mediaType }))
  return { kind: 'downloaded', url, name: input.name }
}

/** The words for a medium too large to read whole for a preview or a player. */
export const overPreview = (bytes: number, limit: number): string =>
  `这个文件有 ${sizeWords(bytes)}，超过预览的上限 ${sizeWords(limit)}，可以用「取回」保存原件。`
