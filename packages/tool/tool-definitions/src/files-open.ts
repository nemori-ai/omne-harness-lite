import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import { open, type ImageBudget } from '@omne-harness/image'
import type { Outcome } from '@omne-harness/operation-result'
import type { ToolResult } from '@omne-harness/tool-contract'
import type {
  ToolMediaFragment,
  ToolMediaProduct,
  ToolMediaReader,
  ToolMediaReadRefusal,
  ToolMessageContentBlock,
  ToolPrimitiveFailure,
} from '@omne-harness/tool-contract/provider'
import type { FilesAuthorEnvironment } from './environment.ts'
import {
  blocksResult,
  contentBlock,
  imageBudgetFields,
  imageBudgetOf,
  limitField,
  PICTURE_REFUSALS,
  productBlock,
  textBlock,
  unstored,
} from './pictures.ts'
import type { Arguments, Field } from './protocol.ts'
import { confirmation } from './text.ts'

export const openLimitFields: readonly Field[] = [
  limitField(
    'openMaxBytes',
    'Required positive safe integer: the largest file open reads, in bytes.',
  ),
  limitField(
    'openVideoMaxBytes',
    'Required positive safe integer: the largest video open reads, in bytes.',
  ),
  ...imageBudgetFields,
]
export type OpenLimits = Readonly<{ maxBytes: number; videoMaxBytes: number; budget: ImageBudget }>

export function openLimits(number: (name: string, minimum: number) => number): OpenLimits {
  return {
    maxBytes: number('openMaxBytes', 1),
    videoMaxBytes: number('openVideoMaxBytes', 1),
    budget: imageBudgetOf(number),
  }
}

/** A picture's type comes from its bytes; a recording or a video is kept as the type its name says. */
type Typed =
  | Readonly<{ kind: 'picture' }>
  | Readonly<{ kind: 'recording' | 'video' | 'document'; mediaType: string }>

const PICTURES = new Set(['png', 'jpg', 'jpeg', 'webp'])
const TYPED: Readonly<Record<string, string>> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  pdf: 'application/pdf',
}
const HELD = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'application/pdf',
])
const isVideo = (mediaType: string) => mediaType.toLowerCase().startsWith('video/')
const isPdf = (mediaType: string) => mediaType.toLowerCase() === 'application/pdf'
const ID = 'Files.open'
const TAKES =
  'open takes PNG, JPEG or WebP pictures, WAV or MP3 recordings, PDF documents, and MP4, M4V, MOV or WebM videos'
const NO_DECODER =
  'unavailable reason=no-decoder this server reads no video; the operator sets OMNE_FFMPEG and OMNE_FFPROBE'
const ONLY_VIDEO = 'an interval is read only from a video'

function kindOfPath(path: string): Typed | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return undefined
  const extension = name.slice(dot + 1).toLowerCase()
  if (PICTURES.has(extension)) return { kind: 'picture' }
  const mediaType = TYPED[extension]
  if (mediaType === undefined) return undefined
  if (isPdf(mediaType)) return { kind: 'document', mediaType }
  return { kind: isVideo(mediaType) ? 'video' : 'recording', mediaType }
}

export type OpenRequest = Readonly<{ fragment: ToolMediaFragment | null }> &
  (Readonly<{ path: string }> | Readonly<{ ref: ContentReference }>)

function fragmentOf(args: Arguments): ToolMediaFragment | null | string {
  const startSeconds = args.seconds('start_seconds')
  const endSeconds = args.seconds('end_seconds')
  const modalities = args.has('modalities') ? args.strings('modalities') : undefined
  const frames = args.frames()
  if (startSeconds === undefined || endSeconds === undefined)
    return startSeconds === endSeconds && modalities === undefined && frames === undefined
      ? null
      : 'rejected reason=invalid start_seconds and end_seconds go together, and modalities and frames go with them'
  return {
    startSeconds,
    endSeconds,
    ...(modalities === undefined ? {} : { modalities }),
    ...(frames === undefined ? {} : { frames }),
  }
}

export function openRequestOf(args: Arguments): OpenRequest | string {
  if (args.has('path') === args.has('ref'))
    return 'rejected reason=invalid give exactly one of path and ref'
  const fragment = fragmentOf(args)
  if (typeof fragment === 'string') return fragment
  return args.has('path')
    ? { path: args.text('path'), fragment }
    : { ref: args.reference('ref'), fragment }
}

export type Opened = Readonly<{ line: string | null; blocks: readonly ToolMessageContentBlock[] }>
type Reach = Readonly<{
  files: FilesAuthorEnvironment['files']
  media: FilesAuthorEnvironment['media']
  reader: ToolMediaReader | undefined
}>

const said = (line: string): Opened => ({ line, blocks: [] })
const refusalLine = (refusal: ToolMediaReadRefusal) =>
  refusal.status === 'cancelled'
    ? 'cancelled'
    : `${refusal.status} reason=${refusal.reason}${refusal.detail === '' ? '' : ` ${refusal.detail}`}`

function fromReader(
  answer: Outcome<readonly ContentBlock[], ToolMediaReadRefusal>,
  after: readonly ToolMessageContentBlock[] = [],
): Opened {
  return 'failure' in answer
    ? said(refusalLine(answer.failure))
    : { line: null, blocks: [...answer.ok.map(contentBlock), ...after] }
}

/** A note on a relative path comes only with a refusal, and a refusal always has a line to carry it. */
export function openedResult(opened: Opened, note: string): ToolResult<ToolMessageContentBlock> {
  return blocksResult(
    opened.line === null
      ? opened.blocks
      : [textBlock(`${ID}.text`, `${opened.line}${note}`), ...opened.blocks],
  )
}

/** One open of a path: where it reads, how it names the path in its answer, and its limits. */
export type PathOpening = Readonly<{
  path: string
  header: string
  reach: Reach
  limits: OpenLimits
  signal: AbortSignal
}>
type Kept = Readonly<{ bytes: Uint8Array; product: ToolMediaProduct }>

async function wholeFile(o: PathOpening, maxBytes: number, what: string) {
  const read = await o.reach.files.read({ path: o.path, limitBytes: maxBytes + 1 })
  if (read.kind !== 'done') return said(confirmation(read, () => ''))
  const { bytes } = read.value
  return bytes.byteLength > maxBytes
    ? said(`rejected reason=over-budget ${o.header} the ${what} is larger than ${maxBytes} bytes`)
    : bytes
}

async function kept(o: PathOpening, mediaType: string, bytes: Uint8Array, what: string) {
  const stored = await o.reach.media.put({ mediaType, bytes })
  return 'failure' in stored ? said(unstored(stored.failure, o.header, what)) : stored.ok
}

async function keptFile(o: PathOpening, mediaType: string, maxBytes: number, what: string) {
  const bytes = await wholeFile(o, maxBytes, what)
  if (!(bytes instanceof Uint8Array)) return bytes
  const product = await kept(o, mediaType, bytes, what)
  return 'line' in product ? product : { bytes, product }
}

const doneLine = (o: PathOpening, { bytes, product }: Kept) =>
  `done Files open ${o.header} media_type=${product.ref.mediaType} bytes=${bytes.byteLength}`

/** Reads the whole file, passes it through the image budget, then hands it to the store. */
async function openPicture(o: PathOpening): Promise<Opened> {
  const bytes = await wholeFile(o, o.limits.maxBytes, 'file')
  if (!(bytes instanceof Uint8Array)) return bytes
  const picture = await open({ bytes, budget: o.limits.budget, signal: o.signal })
  if (picture.kind !== 'opened')
    return said(`rejected reason=${PICTURE_REFUSALS[picture.reason]} ${o.header}`)
  const { mediaType, orientedWidth, orientedHeight } = picture.declaration
  await picture.handle.close()
  const product = await kept(o, mediaType, picture.verifiedBytes, 'picture')
  if ('line' in product) return product
  return {
    line: `done Files open ${o.header} media_type=${mediaType} width=${orientedWidth} height=${orientedHeight} bytes=${bytes.byteLength}`,
    blocks: [productBlock(ID, product)],
  }
}

async function openRecording(o: PathOpening, mediaType: string): Promise<Opened> {
  const file = await keptFile(o, mediaType, o.limits.maxBytes, 'recording')
  return 'line' in file
    ? file
    : { line: doneLine(o, file), blocks: [productBlock(ID, file.product)] }
}

async function openVideo(
  o: PathOpening,
  mediaType: string,
  fragment: ToolMediaFragment | null,
): Promise<Opened> {
  const { reader } = o.reach
  if (fragment !== null && reader === undefined) return said(NO_DECODER)
  const file = await keptFile(o, mediaType, o.limits.videoMaxBytes, 'video')
  if ('line' in file) return file
  const { ref } = file.product
  const block = productBlock(ID, file.product, o.path.slice(o.path.lastIndexOf('/') + 1))
  if (reader === undefined)
    return {
      line: `${doneLine(o, file)}; this server reads no video, so its length and size are not known`,
      blocks: [block],
    }
  return fragment === null
    ? fromReader(await reader.describe({ ref }, o.signal), [block])
    : fromReader(await reader.read({ ref, fragment }, o.signal))
}

async function openDocument(o: PathOpening, mediaType: string): Promise<Opened> {
  const file = await keptFile(o, mediaType, o.limits.maxBytes, 'document')
  if ('line' in file) return file
  const name = o.path.slice(o.path.lastIndexOf('/') + 1)
  return { line: doneLine(o, file), blocks: [productBlock(ID, file.product, name)] }
}

export async function openPath(
  o: PathOpening,
  fragment: ToolMediaFragment | null,
): Promise<Opened> {
  const typed = kindOfPath(o.path)
  if (typed === undefined) return said(`rejected reason=not-media ${o.header} ${TAKES}`)
  if (typed.kind !== 'video' && fragment !== null)
    return said(`rejected reason=invalid ${o.header} ${ONLY_VIDEO}`)
  switch (typed.kind) {
    case 'video':
      return openVideo(o, typed.mediaType, fragment)
    case 'picture':
      return openPicture(o)
    case 'recording':
      return openRecording(o, typed.mediaType)
    case 'document':
      return openDocument(o, typed.mediaType)
  }
}

/** Another tenant's medium, one that is not there and one being deleted all answer the same. */
function unheld(failure: ToolPrimitiveFailure): string {
  if (failure.kind === 'unavailable')
    return `unavailable the medium was not held: ${failure.reason}`
  if (failure.kind === 'unknown')
    return `unknown whether the medium is held is not known: ${failure.reason}`
  if (failure.kind === 'cancelled') return 'cancelled'
  return 'rejected reason=not-found there is no such medium of this tenant'
}

/** Holds a picture or a recording the tenant keeps, or reads a video of it: no bytes are copied. */
export async function openReference(
  ref: ContentReference,
  reach: Reach,
  fragment: ToolMediaFragment | null,
  signal: AbortSignal,
): Promise<Opened> {
  if (isVideo(ref.mediaType)) {
    if (reach.reader === undefined) return said(NO_DECODER)
    return fromReader(
      fragment === null
        ? await reach.reader.describe({ ref }, signal)
        : await reach.reader.read({ ref, fragment }, signal),
    )
  }
  if (!HELD.has(ref.mediaType.toLowerCase()))
    return said(`rejected reason=not-media the medium is ${ref.mediaType}; ${TAKES}`)
  if (fragment !== null) return said(`rejected reason=invalid ${ONLY_VIDEO}`)
  const held = await reach.media.hold({ ref })
  if ('failure' in held) return said(unheld(held.failure))
  return {
    line: `done Files open media_type=${held.ok.ref.mediaType} bytes=${held.ok.ref.bytes}`,
    blocks: [productBlock(ID, held.ok, isPdf(held.ok.ref.mediaType) ? 'document.pdf' : undefined)],
  }
}
