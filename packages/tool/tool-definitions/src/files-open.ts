import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import { extensionOf, kindOf } from '@omne-harness/file-kind'
import { open, type ImageBudget } from '@omne-harness/image'
import type { Outcome } from '@omne-harness/operation-result'
import type { ToolResult } from '@omne-harness/tool-contract'
import {
  ToolCallError,
  type ToolMediaFragment,
  type ToolMediaProduct,
  type ToolMediaReader,
  type ToolMediaReadRefusal,
  type ToolMessageContentBlock,
} from '@omne-harness/tool-contract/provider'
import { oneProblem } from './argument-check.ts'
import type { FilesAuthorEnvironment } from './environment.ts'
import { fileFailure, namedPath, type FileAsk } from './files-failures.ts'
import {
  NO_VIDEO_READER,
  pictureFailure,
  referenceFailure,
  storeFailure,
  videoFailure,
  type PictureSize,
} from './media-failures.ts'
import {
  blocksResult,
  contentBlock,
  imageBudgetFields,
  imageBudgetOf,
  limitField,
  productBlock,
  textBlock,
} from './pictures.ts'
import type { Failed } from './program-side.ts'
import type { Arguments, Field } from './protocol.ts'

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
export type OpenLimits = Readonly<{
  maxBytes: number
  videoMaxBytes: number
  budget: ImageBudget
  picture: PictureSize
}>

export function openLimits(number: (name: string, minimum: number) => number): OpenLimits {
  return {
    maxBytes: number('openMaxBytes', 1),
    videoMaxBytes: number('openVideoMaxBytes', 1),
    budget: imageBudgetOf(number),
    picture: { width: number('imageMaxWidth', 1), height: number('imageMaxHeight', 1) },
  }
}

/** A picture's type comes from its bytes; a recording or a video is kept as the type its name says. */
type Typed =
  | Readonly<{ kind: 'picture' }>
  | Readonly<{ kind: 'recording' | 'video' | 'document'; mediaType: string }>

/** Read as text, or as the file itself by a model that takes it. */
const DOCUMENTS: ReadonlyMap<string, string> = new Map(
  ['pdf', 'docx', 'xlsx', 'pptx', 'docm', 'xlsm', 'pptm'].map(extension => [
    kindOf(extension)!.mediaType,
    extension,
  ]),
)
const HELD = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  ...DOCUMENTS.keys(),
])
const OPENED = new Set([...HELD, 'video/mp4', 'video/quicktime', 'video/webm'])
const isVideo = (mediaType: string) => mediaType.toLowerCase().startsWith('video/')
const ID = 'Files.open'
const TAKES =
  'open takes PNG, JPEG or WebP pictures, WAV or MP3 recordings, PDF, Word, Excel and PowerPoint documents, and MP4, M4V, MOV or WebM videos'
const ONLY_VIDEO = 'an interval is read only from a video; leave these fields out'

function kindOfPath(path: string): Typed | undefined {
  const mediaType = kindOf(extensionOf(path))?.mediaType
  if (mediaType === undefined || !OPENED.has(mediaType)) return undefined
  if (mediaType.startsWith('image/')) return { kind: 'picture' }
  if (DOCUMENTS.has(mediaType)) return { kind: 'document', mediaType }
  return { kind: isVideo(mediaType) ? 'video' : 'recording', mediaType }
}

export type OpenRequest = Readonly<{ fragment: ToolMediaFragment | null }> &
  (Readonly<{ path: string }> | Readonly<{ ref: ContentReference }>)

const INTERVAL = ['start_seconds', 'end_seconds', 'modalities', 'frames'] as const

function fragmentOf(args: Arguments): ToolMediaFragment | null | Failed {
  const startSeconds = args.seconds('start_seconds')
  const endSeconds = args.seconds('end_seconds')
  const modalities = args.has('modalities') ? args.strings('modalities') : undefined
  const frames = args.frames()
  if (startSeconds === undefined || endSeconds === undefined) {
    if (!INTERVAL.some(name => args.has(name))) return null
    const missing = startSeconds === undefined ? 'start_seconds' : 'end_seconds'
    return invalid(missing, null, 'it is missing; an interval of a video takes start and end')
  }
  return {
    startSeconds,
    endSeconds,
    ...(modalities === undefined ? {} : { modalities }),
    ...(frames === undefined ? {} : { frames }),
  }
}

export function openRequestOf(args: Arguments): OpenRequest | Failed {
  if (args.has('path') === args.has('ref'))
    return invalid(
      'path and ref',
      args.has('path') ? 'both' : 'neither',
      'one of the two says what to open',
    )
  const fragment = fragmentOf(args)
  if (fragment !== null && 'failure' in fragment) return fragment
  return args.has('path')
    ? { path: args.text('path'), fragment }
    : { ref: args.reference('ref'), fragment }
}

export type Opened =
  | Readonly<{ line: string | null; blocks: readonly ToolMessageContentBlock[] }>
  | Failed
type Reach = Readonly<{
  media: FilesAuthorEnvironment['media']
  reader: ToolMediaReader | undefined
}>

const invalid = (at: string, got: string | null, takes: string): Failed => ({
  failure: { kind: 'invalid', problems: oneProblem(at, got, takes) },
})
const closed = (why: string, instead: string): Failed => ({
  failure: { kind: 'closed', why, instead },
})
const NO_READER: Failed = { failure: NO_VIDEO_READER }

function fromReader(
  answer: Outcome<readonly ContentBlock[], ToolMediaReadRefusal>,
  after: readonly ToolMessageContentBlock[] = [],
): Opened {
  return 'failure' in answer
    ? { failure: videoFailure(answer.failure) }
    : { line: null, blocks: [...answer.ok.map(contentBlock), ...after] }
}

export function openedResult(opened: Opened): ToolResult<ToolMessageContentBlock> {
  if ('failure' in opened) throw new ToolCallError(opened.failure)
  return blocksResult(
    opened.line === null ? opened.blocks : [textBlock(`${ID}.text`, opened.line), ...opened.blocks],
  )
}

/** One open of a path: where it reads, how it names the path in its answer, and its limits. */
export type PathOpening = Readonly<{
  ask: FileAsk
  header: string
  reach: Reach
  limits: OpenLimits
  signal: AbortSignal
}>
type Kept = Readonly<{ bytes: Uint8Array; product: ToolMediaProduct }>
const saidPath = ({ ask }: PathOpening) => namedPath(ask.path, ask.directory)
const fileName = ({ ask }: PathOpening) => ask.path.slice(ask.path.lastIndexOf('/') + 1)

async function wholeFile(o: PathOpening, maxBytes: number): Promise<Uint8Array | Failed> {
  const { files, path } = o.ask
  const read = await files.read({ path, limitBytes: maxBytes + 1 })
  if (read.kind !== 'done') return { failure: await fileFailure(read, o.ask) }
  const { bytes } = read.value
  return bytes.byteLength > maxBytes
    ? closed(
        `${saidPath(o)} is larger than ${String(maxBytes)} bytes, the most that is opened`,
        'open a smaller copy; with Shell among your tools, make one there',
      )
    : bytes
}

async function kept(o: PathOpening, mediaType: string, bytes: Uint8Array): Promise<Kept | Failed> {
  const stored = await o.reach.media.put({ mediaType, bytes })
  return 'failure' in stored
    ? { failure: storeFailure(stored.failure, saidPath(o)) }
    : { bytes, product: stored.ok }
}

async function keptFile(o: PathOpening, mediaType: string, maxBytes: number) {
  const bytes = await wholeFile(o, maxBytes)
  return 'failure' in bytes ? bytes : kept(o, mediaType, bytes)
}

const doneLine = (o: PathOpening, { bytes, product }: Kept) =>
  `done Files open ${o.header} media_type=${product.ref.mediaType} bytes=${bytes.byteLength}`

/** Reads the whole file, passes it through the image budget, then hands it to the store. */
async function openPicture(o: PathOpening): Promise<Opened> {
  const { budget, picture: size, maxBytes } = o.limits
  const bytes = await wholeFile(o, maxBytes)
  if ('failure' in bytes) return bytes
  const picture = await open({ bytes, budget, signal: o.signal })
  if (picture.kind !== 'opened')
    return { failure: pictureFailure(picture.reason, saidPath(o), size) }
  const { mediaType, orientedWidth, orientedHeight } = picture.declaration
  await picture.handle.close()
  const file = await kept(o, mediaType, picture.verifiedBytes)
  if ('failure' in file) return file
  return {
    line: `done Files open ${o.header} media_type=${mediaType} width=${orientedWidth} height=${orientedHeight} bytes=${bytes.byteLength}`,
    blocks: [productBlock(ID, file.product)],
  }
}

async function openRecording(o: PathOpening, mediaType: string): Promise<Opened> {
  const file = await keptFile(o, mediaType, o.limits.maxBytes)
  return 'failure' in file
    ? file
    : { line: doneLine(o, file), blocks: [productBlock(ID, file.product)] }
}

async function openVideo(
  o: PathOpening,
  mediaType: string,
  fragment: ToolMediaFragment | null,
): Promise<Opened> {
  const { reader } = o.reach
  if (fragment !== null && reader === undefined) return NO_READER
  const file = await keptFile(o, mediaType, o.limits.videoMaxBytes)
  if ('failure' in file) return file
  const { ref } = file.product
  const block = productBlock(ID, file.product, fileName(o))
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
  const file = await keptFile(o, mediaType, o.limits.maxBytes)
  if ('failure' in file) return file
  const name = fileName(o)
  return { line: doneLine(o, file), blocks: [productBlock(ID, file.product, name)] }
}

const notVideo = () => invalid('start_seconds and end_seconds', null, ONLY_VIDEO)

export async function openPath(
  o: PathOpening,
  fragment: ToolMediaFragment | null,
): Promise<Opened> {
  const typed = kindOfPath(o.ask.path)
  if (typed === undefined)
    return closed(
      `${saidPath(o)} is not a kind of file that is opened: ${TAKES}`,
      'Files read shows a text',
    )
  if (typed.kind !== 'video' && fragment !== null) return notVideo()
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

/** Holds a picture or a recording the tenant keeps, or reads a video of it: no bytes are copied. */
export async function openReference(
  ref: ContentReference,
  reach: Reach,
  fragment: ToolMediaFragment | null,
  signal: AbortSignal,
): Promise<Opened> {
  if (isVideo(ref.mediaType)) {
    if (reach.reader === undefined) return NO_READER
    return fromReader(
      fragment === null
        ? await reach.reader.describe({ ref }, signal)
        : await reach.reader.read({ ref, fragment }, signal),
    )
  }
  if (!HELD.has(ref.mediaType.toLowerCase()))
    return closed(
      `the medium is ${ref.mediaType}, and that is not opened: ${TAKES}`,
      'Files save writes it to a file, for programs to work on',
    )
  if (fragment !== null) return notVideo()
  const held = await reach.media.hold({ ref })
  if ('failure' in held) return { failure: referenceFailure(held.failure) }
  const extension = DOCUMENTS.get(held.ok.ref.mediaType.toLowerCase())
  const name = extension === undefined ? undefined : `document.${extension}`
  return {
    line: `done Files open media_type=${held.ok.ref.mediaType} bytes=${held.ok.ref.bytes}`,
    blocks: [productBlock(ID, held.ok, name)],
  }
}
