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

export type MediaKind = 'picture' | 'recording' | 'video'
type Typed = Readonly<{ kind: MediaKind; mediaType: string }>

const BY_EXTENSION: Readonly<Record<string, Typed>> = {
  png: { kind: 'picture', mediaType: 'image/png' },
  jpg: { kind: 'picture', mediaType: 'image/jpeg' },
  jpeg: { kind: 'picture', mediaType: 'image/jpeg' },
  webp: { kind: 'picture', mediaType: 'image/webp' },
  wav: { kind: 'recording', mediaType: 'audio/wav' },
  mp3: { kind: 'recording', mediaType: 'audio/mpeg' },
  mp4: { kind: 'video', mediaType: 'video/mp4' },
  m4v: { kind: 'video', mediaType: 'video/mp4' },
  mov: { kind: 'video', mediaType: 'video/quicktime' },
  webm: { kind: 'video', mediaType: 'video/webm' },
}
const BY_MEDIA_TYPE: Readonly<Record<string, MediaKind>> = {
  'image/png': 'picture',
  'image/jpeg': 'picture',
  'image/webp': 'picture',
  'audio/wav': 'recording',
  'audio/x-wav': 'recording',
  'audio/mpeg': 'recording',
}
const ID = 'Files.open'
const TAKES =
  'open takes PNG, JPEG or WebP pictures, WAV or MP3 recordings, and MP4, M4V, MOV or WebM videos'
const NO_DECODER =
  'unavailable reason=no-decoder this server reads no video; the operator sets OMNE_FFMPEG and OMNE_FFPROBE'
const ONLY_VIDEO = 'an interval is read only from a video'

export function kindOfPath(path: string): Typed | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? undefined : BY_EXTENSION[name.slice(dot + 1).toLowerCase()]
}

/** Any video type is read as a video: the reader, not the name, says whether it decodes. */
export function kindOfReference(ref: ContentReference): MediaKind | undefined {
  const type = ref.mediaType.toLowerCase()
  return type.startsWith('video/') ? 'video' : BY_MEDIA_TYPE[type]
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

export function openedResult(opened: Opened, note: string): ToolResult<ToolMessageContentBlock> {
  if (opened.line !== null)
    return blocksResult([textBlock(`${ID}.text`, `${opened.line}${note}`), ...opened.blocks])
  return blocksResult([
    ...opened.blocks,
    ...(note === '' ? [] : [textBlock(`${ID}.note`, note.trim())]),
  ])
}

async function wholeFile(
  path: string,
  header: string,
  files: Reach['files'],
  maxBytes: number,
  what: string,
): Promise<Uint8Array | Opened> {
  const read = await files.read({ path, limitBytes: maxBytes + 1 })
  if (read.kind !== 'done') return said(confirmation(read, () => ''))
  const { bytes } = read.value
  return bytes.byteLength > maxBytes
    ? said(`rejected reason=over-budget ${header} the ${what} is larger than ${maxBytes} bytes`)
    : bytes
}

async function kept(
  media: Reach['media'],
  input: Readonly<{ mediaType: string; bytes: Uint8Array }>,
  header: string,
  what: string,
): Promise<ToolMediaProduct | Opened> {
  const stored = await media.put(input)
  return 'failure' in stored ? said(unstored(stored.failure, header, what)) : stored.ok
}

/** Reads the whole file, passes it through the image budget, then hands it to the store. */
async function openPicture(path: string, header: string, reach: Reach, limits: OpenLimits) {
  const bytes = await wholeFile(path, header, reach.files, limits.maxBytes, 'file')
  if (!(bytes instanceof Uint8Array)) return bytes
  const picture = await open({ bytes, budget: limits.budget })
  if (picture.kind !== 'opened')
    return said(`rejected reason=${PICTURE_REFUSALS[picture.reason]} ${header}`)
  const { mediaType, orientedWidth, orientedHeight } = picture.declaration
  await picture.handle.close()
  const product = await kept(
    reach.media,
    { mediaType, bytes: picture.verifiedBytes },
    header,
    'picture',
  )
  if ('line' in product) return product
  return {
    line: `done Files open ${header} media_type=${mediaType} width=${orientedWidth} height=${orientedHeight} bytes=${bytes.byteLength}`,
    blocks: [productBlock(ID, product)],
  }
}

async function openRecording(
  path: string,
  header: string,
  reach: Reach,
  limits: OpenLimits,
  mediaType: string,
) {
  const bytes = await wholeFile(path, header, reach.files, limits.maxBytes, 'recording')
  if (!(bytes instanceof Uint8Array)) return bytes
  const product = await kept(reach.media, { mediaType, bytes }, header, 'recording')
  if ('line' in product) return product
  return {
    line: `done Files open ${header} media_type=${product.ref.mediaType} bytes=${bytes.byteLength}`,
    blocks: [productBlock(ID, product)],
  }
}

async function openVideo(
  path: string,
  header: string,
  reach: Reach,
  limits: OpenLimits,
  mediaType: string,
  fragment: ToolMediaFragment | null,
  signal: AbortSignal,
): Promise<Opened> {
  const { reader } = reach
  if (fragment !== null && reader === undefined) return said(NO_DECODER)
  const bytes = await wholeFile(path, header, reach.files, limits.videoMaxBytes, 'video')
  if (!(bytes instanceof Uint8Array)) return bytes
  const product = await kept(reach.media, { mediaType, bytes }, header, 'video')
  if ('line' in product) return product
  const file = productBlock(ID, product, path.slice(path.lastIndexOf('/') + 1))
  if (reader === undefined)
    return {
      line: `done Files open ${header} media_type=${product.ref.mediaType} bytes=${bytes.byteLength}; this server reads no video, so its length and size are not known`,
      blocks: [file],
    }
  return fragment === null
    ? fromReader(await reader.describe({ ref: product.ref }, signal), [file])
    : fromReader(await reader.read({ ref: product.ref, fragment }, signal))
}

export async function openPath(
  path: string,
  header: string,
  reach: Reach,
  limits: OpenLimits,
  fragment: ToolMediaFragment | null,
  signal: AbortSignal,
): Promise<Opened> {
  const typed = kindOfPath(path)
  if (typed === undefined) return said(`rejected reason=not-media ${header} ${TAKES}`)
  if (typed.kind === 'video')
    return openVideo(path, header, reach, limits, typed.mediaType, fragment, signal)
  if (fragment !== null) return said(`rejected reason=invalid ${header} ${ONLY_VIDEO}`)
  return typed.kind === 'picture'
    ? openPicture(path, header, reach, limits)
    : openRecording(path, header, reach, limits, typed.mediaType)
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
  const kind = kindOfReference(ref)
  if (kind === undefined)
    return said(`rejected reason=not-media the medium is ${ref.mediaType}; ${TAKES}`)
  if (kind === 'video') {
    if (reach.reader === undefined) return said(NO_DECODER)
    return fromReader(
      fragment === null
        ? await reach.reader.describe({ ref }, signal)
        : await reach.reader.read({ ref, fragment }, signal),
    )
  }
  if (fragment !== null) return said(`rejected reason=invalid ${ONLY_VIDEO}`)
  const held = await reach.media.hold({ ref })
  if ('failure' in held) return said(unheld(held.failure))
  return {
    line: `done Files open media_type=${held.ok.ref.mediaType} bytes=${held.ok.ref.bytes}`,
    blocks: [productBlock(ID, held.ok)],
  }
}
