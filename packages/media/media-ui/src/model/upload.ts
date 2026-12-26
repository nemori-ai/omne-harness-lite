import type { FileRange } from '@omne-harness/file-view-contract'
import type { MediaProtocol } from '@omne-harness/media-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import { sizeWords } from './size-words.ts'

export type MediaClient = ClientOf<MediaProtocol>
type Answer<K extends keyof MediaClient> = MediaClient[K] extends (
  ...args: never[]
) => Promise<infer R>
  ? R
  : never
type Body<K extends keyof MediaClient> =
  Extract<Answer<K>, { outcome: 'succeeded' }> extends { body: infer B } ? B : never

export type Committed = Body<'commit-upload'>
export type Reference = Committed['ref']
export type DisplayTarget = NonNullable<Parameters<MediaClient['read-media-page']>[0]['target']>
type Status = Body<'query-upload'>['status']

export type FailedUpload = Readonly<{ kind: 'failed'; reason: string; again?: true }>

export type UploadOutcome =
  | (Committed & Readonly<{ kind: 'committed' }>)
  | FailedUpload
  | Readonly<{ kind: 'cancelled' }>

export type UploadInput = Readonly<{
  client: MediaClient
  tenant: TenantId
  /** The name of this upload: the client gives it, and asks by it when an answer is lost. */
  upload: string
  mediaType: string
  size: number
  read: () => Promise<Readonly<{ kind: 'bytes'; bytes: Uint8Array }> | FailedUpload>
  /** The file name, shown with it later; an end that cannot take one gets the upload without it. */
  name?: string
  progress: (sentBytes: number) => void
  cancelled: () => boolean
}>

const RECOVERIES = 2
const NOT_SENT = { outcome: 'not-sent' } as const
const WORDS: Readonly<Record<string, readonly [string, boolean]>> = {
  limited: ['超过大小上限', false],
  unsupported: ['这种类型的文件不收', false],
  'type-mismatch': ['内容不是它声明的类型', false],
  'over-budget': ['图片太大，解码不了', false],
  denied: ['没有权限，或登录已失效', false],
  'protocol-rejected': ['这里传不了附件', false],
  'stage-not-provided': ['这里传不了附件', false],
  'digest-mismatch': ['传到的内容与原件对不上', true],
  'other-bytes': ['传到的内容与原件对不上', true],
  'beyond-declared': ['传到的内容与原件对不上', true],
  'not-found': ['这次上传在服务端已经不在了', true],
  committed: ['这次上传在服务端已经收尾了', true],
  unavailable: ['服务端暂时收不了，稍后再试', true],
  'basis-unavailable': ['服务端暂时收不了，稍后再试', true],
}
const NOT_TAKEN: readonly [string, boolean] = ['服务端没有收下这份文件', true]
const failed = (reason: string): UploadOutcome => ({ kind: 'failed', reason })

function refusal(answer: { outcome: string; body?: unknown }): UploadOutcome {
  const reason = (answer.body as { reason?: unknown } | undefined)?.reason
  const [words, again] =
    (typeof reason === 'string' ? WORDS[reason] : undefined) ?? WORDS[answer.outcome] ?? NOT_TAKEN
  return again ? { kind: 'failed', reason: words, again } : failed(words)
}

const tooLarge = ({ limit }: Readonly<{ limit?: number }>): string =>
  limit === undefined ? '超过大小上限' : `超过大小上限（最多 ${sizeWords(limit)}）`

// The client throws only before anything is sent: such a call did not leave.
async function sent<T>(call: () => Promise<T>): Promise<T | typeof NOT_SENT> {
  try {
    return await call()
  } catch {
    return NOT_SENT
  }
}

async function digestOf(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
  return `sha256:${[...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')}`
}

type Uploading = Extract<Status, { kind: 'uploading' }>
type Turn = Status | UploadOutcome
type Left = Readonly<{ outcome: string; body?: unknown }>
const LOST: UploadOutcome = { kind: 'failed', reason: '连不上服务，没有传完', again: true }
const NOT_KNOWN: UploadOutcome = { kind: 'failed', reason: '不知道传上去没有', again: true }

/** What a call that did not succeed leaves: ask where the upload is, go on from the server's count, or stop. */
function unsettled(answer: Left, status: Uploading, resume: string): Turn | 'ask' {
  if (answer.outcome === 'unknown') return 'ask'
  if (answer.outcome === 'not-sent') return LOST
  const body = (answer.body ?? {}) as { reason?: unknown; nextSequence?: unknown }
  const counted = answer.outcome === 'invalid' && body.reason === resume
  return counted && typeof body.nextSequence === 'number'
    ? { ...status, nextSequence: body.nextSequence }
    : refusal(answer)
}

async function begin(input: UploadInput) {
  const { client, tenant, upload, size, name } = input
  const plain = { tenant, upload, mediaType: input.mediaType, bytes: size }
  if (name === undefined || name === '') return sent(() => client['begin-upload'](plain))
  const begun = await sent(() => client['begin-upload']({ ...plain, name }))
  const older = begun.outcome === 'unavailable' || begun.outcome === 'protocol-rejected'
  return older ? sent(() => client['begin-upload'](plain)) : begun
}

/** Begins with the size, so what is too large is never read; appends part after part and commits; a lost answer is asked for by the upload's name. */
export async function uploadMedium(input: UploadInput): Promise<UploadOutcome> {
  const { client, tenant, upload } = input
  let bytes = new Uint8Array()
  let digest = ''
  let asked = 0
  const where = async (): Promise<Turn> => {
    asked += 1
    if (asked > RECOVERIES) return NOT_KNOWN
    const found = await sent(() => client['query-upload']({ tenant, upload }))
    if (found.outcome === 'succeeded') return found.body.status
    return found.outcome === 'not-sent' ? LOST : refusal(found)
  }
  const otherwise = (answer: Left, status: Uploading, resume: string): Turn | Promise<Turn> => {
    const left = unsettled(answer, status, resume)
    return left === 'ask' ? where() : left
  }
  const append = async (status: Uploading, offset: number): Promise<Turn> => {
    const { nextSequence: sequence, partBytes } = status
    const part = bytes.subarray(offset, offset + partBytes)
    const answer = await sent(() =>
      client['append-upload-part']({ tenant, upload, sequence, part }),
    )
    if (answer.outcome !== 'succeeded') return otherwise(answer, status, 'gap')
    input.progress(Math.min(offset + part.byteLength, bytes.byteLength))
    return { ...status, nextSequence: answer.body.nextSequence }
  }
  const commit = async (status: Uploading): Promise<Turn> => {
    const answer = await sent(() => client['commit-upload']({ tenant, upload, digest }))
    if (answer.outcome !== 'succeeded') return otherwise(answer, status, 'incomplete')
    return { kind: 'committed', ...answer.body }
  }

  const begun = await begin(input)
  let turn: Turn
  if (begun.outcome === 'succeeded') turn = begun.body.status
  else if (begun.outcome === 'unknown') turn = await where()
  else if (begun.outcome === 'limited') return failed(tooLarge(begun.body))
  else return begun.outcome === 'not-sent' ? LOST : refusal(begun)
  if (turn.kind === 'uploading') {
    if (input.cancelled()) return { kind: 'cancelled' }
    const read = await input.read()
    if (read.kind === 'failed') return read
    bytes = new Uint8Array(read.bytes)
    digest = await digestOf(bytes)
  }
  while (turn.kind === 'uploading') {
    if (input.cancelled()) return { kind: 'cancelled' }
    const offset = turn.nextSequence * turn.partBytes
    turn = await (offset < bytes.byteLength ? append(turn, offset) : commit(turn))
  }
  return turn.kind === 'committed' ? { kind: 'committed', ref: turn.ref, facts: turn.facts } : turn
}

type Unreadable = Readonly<{ kind: 'unreadable'; reason: string }>
type Bytes = Readonly<{ kind: 'read'; mediaType: string; bytes: Uint8Array }>
export type ReadOutcome = Bytes | Unreadable
export type SpanOutcome = ReadOutcome | Readonly<{ kind: 'gone' }>

type ReadInput = Readonly<{
  client: MediaClient
  tenant: TenantId
  ref: Reference
  target: DisplayTarget | null
}>

const GONE = '这份内容不在了'
export const WHOLE: FileRange = { from: 0, to: Number.POSITIVE_INFINITY }
const PAGE_BYTES = 262_144

/** Reads page after page from `from` until `to` or until there is no next one. */
export async function readSpan(
  { client, tenant, ref, target }: ReadInput,
  { from, to }: FileRange,
): Promise<SpanOutcome> {
  const pages: Uint8Array[] = []
  let mediaType = ref.mediaType
  for (let offset: number | null = from; offset !== null && offset < to;) {
    const at: number = offset
    const page: Answer<'read-media-page'> | typeof NOT_SENT = await sent(() =>
      client['read-media-page']({
        tenant,
        ref,
        offset: at,
        limit: Math.min(PAGE_BYTES, to - at),
        ...(target === null ? {} : { target }),
      }),
    )
    if (page.outcome === 'not-sent') return { kind: 'unreadable', reason: '连不上服务' }
    if (page.outcome === 'not-found') return { kind: 'gone' }
    if (page.outcome !== 'succeeded') return { kind: 'unreadable', reason: '服务端没有给出内容' }
    pages.push(page.body.part)
    mediaType = page.body.mediaType
    offset = page.body.next
  }
  const bytes = new Uint8Array(pages.reduce((sum, page) => sum + page.byteLength, 0))
  let filled = 0
  for (const page of pages) {
    bytes.set(page, filled)
    filled += page.byteLength
  }
  return { kind: 'read', mediaType, bytes }
}

export async function readWhole(input: ReadInput): Promise<ReadOutcome> {
  const answer = await readSpan(input, WHOLE)
  return answer.kind === 'gone' ? { kind: 'unreadable', reason: GONE } : answer
}
