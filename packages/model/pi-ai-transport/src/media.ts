import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import type {
  GenerationParameter,
  LlmModelRequest,
  MediaMeasurementFact,
} from '@omne-harness/model-contract'
import type {
  MaterializeFailure,
  ModelMedia,
  ModelMediaFailure,
  ModelMediaLimits,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { JsonValue } from '@omne-harness/json-text'
import { list, object, text } from './chat-completions/json.ts'
import type { PiChatBinding, PiGenerationBinding, PiMaterializedMedia } from './family.ts'
import {
  IMAGE_EDGE,
  IMAGE_PART_OVERHEAD_BYTES,
  base64Bytes,
  estimatedWireBytes,
  imagesOverCount,
  omittedTextOf,
  referenceKey,
  sentSides,
} from './media-fit.ts'
import { isVideoReference } from './video-handle.ts'

/** Reads one medium for the send it was made for: the access is already bound into it. */
export type PiMediaReader = (
  reference: ContentReference,
  limits: ModelMediaLimits,
  signal: AbortSignal,
) => Promise<Outcome<ModelMedia, ModelMediaFailure>>

export function sameReference(left: ContentReference, right: ContentReference): boolean {
  return left.storage === right.storage && left.key === right.key && left.digest === right.digest
}

export type AcceptedMedia = Readonly<{
  prefix: string
  mediaTypes: readonly string[]
  maxBytes: number | undefined
  edge?: number
  fewestBytes?: true
}>
export type FileWire = Readonly<{ mediaTypes: readonly string[]; maxBytes: number }>
type VoiceWire =
  | Readonly<{ formats: Readonly<Record<string, string>> }>
  | Readonly<{ mediaTypes: readonly string[] }>
type MediaWire = Readonly<{
  image: Readonly<{ mediaTypes: readonly string[] }> | null
  voice?: VoiceWire
  file?: FileWire
}>

function voiceTypes(voice: VoiceWire): readonly string[] {
  return 'formats' in voice ? Object.keys(voice.formats) : voice.mediaTypes
}
const WORDS: AcceptedMedia = {
  prefix: 'text/plain',
  mediaTypes: ['text/plain'],
  maxBytes: undefined,
}

export function acceptedLimits(accepted: readonly AcceptedMedia[]): PiChatBinding['mediaLimits'] {
  return reference => {
    const kind = accepted.find(each => reference.mediaType.startsWith(each.prefix))
    if (kind === undefined) return null
    const maxBytes = kind.maxBytes ?? Number.MAX_SAFE_INTEGER
    const image = kind.edge === undefined ? null : { maxWidth: kind.edge, maxHeight: kind.edge }
    return {
      mediaTypes: kind.mediaTypes,
      maxBytes,
      image,
      ...(kind.fewestBytes === true ? { fewestBytes: true as const } : {}),
    }
  }
}

/** Images, speech and files as the wire of a record takes them; words kept apart are always taken. */
export function wireLimits(
  wire: MediaWire,
  bytes: Readonly<{ image?: number | undefined; voice?: number | undefined }>,
): PiChatBinding['mediaLimits'] {
  const { image, voice, file } = wire
  return acceptedLimits([
    ...(image === null
      ? []
      : [
          {
            prefix: 'image/',
            ...image,
            maxBytes: bytes.image,
            edge: IMAGE_EDGE,
            fewestBytes: true as const,
          },
        ]),
    ...(voice === undefined
      ? []
      : [{ prefix: 'audio/', mediaTypes: voiceTypes(voice), maxBytes: bytes.voice }]),
    ...(file?.mediaTypes.map(type => ({
      prefix: type,
      mediaTypes: [type],
      maxBytes: file.maxBytes,
    })) ?? []),
    WORDS,
  ])
}

type Referring = Extract<ContentBlock, { ref: ContentReference }>
export type MediaPlace = Readonly<{
  path: string
  block: Referring
  reference: ContentReference
  role: string
}>

export function mediaPlaces(
  request: Pick<LlmModelRequest, 'system' | 'messages'>,
): readonly MediaPlace[] {
  const seen: MediaPlace[] = []
  const visit = (block: ContentBlock, path: string, role: string): void => {
    if (!block.visibility.toModel || !('ref' in block)) return
    seen.push({ path, block, reference: block.ref, role })
  }
  for (const [index, block] of request.system.entries()) visit(block, `/system/${index}`, 'system')
  for (const [index, message] of request.messages.entries())
    for (const [part, block] of message.blocks.entries())
      visit(block as ContentBlock, `/messages/${index}/blocks/${part}`, message.role)
  return seen
}

export function uniqueReferences(places: readonly MediaPlace[]): readonly ContentReference[] {
  const seen = new Map<string, ContentReference>()
  for (const { reference } of places) seen.set(referenceKey(reference), reference)
  return [...seen.values()]
}

export type ImagePlace = MediaPlace & Readonly<{ limits: ModelMediaLimits; weight: number }>

export type ImageIntake = Readonly<{
  limits: PiChatBinding['mediaLimits']
  most: number | undefined
}>

export function imagePlaces(
  request: Pick<LlmModelRequest, 'system' | 'messages'>,
  accepts: ImageIntake['limits'],
): readonly ImagePlace[] {
  return mediaPlaces(request).flatMap(place => {
    const accepted = isImagePlace(place) ? accepts(place.reference) : null
    return accepted === null ? [] : [imagePlace(place, accepted)]
  })
}

export function isImagePlace(place: MediaPlace): boolean {
  return place.block.kind === 'image'
}

function isToolMedium(place: MediaPlace): boolean {
  return (
    place.role === 'tool' &&
    (place.block.kind === 'voice' || place.block.kind === 'file') &&
    !isVideoReference(place.reference)
  )
}

export function isFitPlace(place: MediaPlace): boolean {
  return isImagePlace(place) || isToolMedium(place)
}

export type FitPlace = ImagePlace & Readonly<{ image: boolean }>

export function fitPlaces(
  request: Pick<LlmModelRequest, 'system' | 'messages'>,
  accepts: ImageIntake['limits'],
): readonly FitPlace[] {
  return mediaPlaces(request).flatMap((place): readonly FitPlace[] => {
    if (!isFitPlace(place)) return []
    const accepted = accepts(place.reference)
    if (accepted === null) return []
    if (isImagePlace(place)) return [{ ...imagePlace(place, accepted), image: true }]
    const weight = IMAGE_PART_OVERHEAD_BYTES + base64Bytes(Number(place.reference.bytes))
    return [{ ...place, limits: accepted, weight, image: false }]
  })
}

export function imagePlace(place: MediaPlace, limits: ModelMediaLimits): ImagePlace {
  const { block, reference } = place
  const sides = block.facts?.kind === 'image' ? block.facts : null
  return {
    ...place,
    limits,
    weight: estimatedWireBytes({
      bytes: Number(reference.bytes),
      widthPixels: sides?.widthPixels ?? null,
      heightPixels: sides?.heightPixels ?? null,
      maxBytes: limits.maxBytes,
      edge: limits.image === null ? null : Math.min(limits.image.maxWidth, limits.image.maxHeight),
    }),
  }
}

const absent = (diagnostic: string): MaterializeFailure => ({
  kind: 'unavailable',
  dependency: 'model-media',
  diagnostic,
})

function misfit(reference: ContentReference, limits: ModelMediaLimits): MaterializeFailure {
  const converted = limits.image !== null && reference.mediaType.startsWith('image/')
  const reason = converted
    ? 'unfit'
    : limits.mediaTypes.includes(reference.mediaType)
      ? 'over-limit'
      : 'type'
  return { kind: 'media', reference, reason, limit: String(limits.maxBytes) }
}

export async function readOne(
  read: PiMediaReader,
  reference: ContentReference,
  limits: ModelMediaLimits,
  signal: AbortSignal,
): Promise<Outcome<PiMaterializedMedia, MaterializeFailure>> {
  let answer: Awaited<ReturnType<PiMediaReader>>
  try {
    answer = await read(reference, limits, signal)
  } catch {
    return { failure: absent('media-source-failed') }
  }
  if ('failure' in answer) {
    const { failure } = answer
    if (failure.kind === 'unavailable') return { failure: absent(failure.diagnostic) }
    if (failure.kind === 'too-large') return { failure: misfit(reference, limits) }
    return { failure: { kind: 'media', reference, reason: 'material-unavailable' } }
  }
  const { mediaType, bytes, measurement } = answer.ok
  if (bytes.byteLength > limits.maxBytes || !limits.mediaTypes.includes(mediaType))
    return { failure: misfit(reference, limits) }
  return { ok: { reference, mime: mediaType, bytes, measurement } }
}

/** Reads what the request refers to other than its images, at this materialization and by reference (MD-45). */
export async function gatherMedia(
  input: Readonly<{
    request: LlmModelRequest
    binding: Pick<PiChatBinding, 'mediaLimits'>
    read: PiMediaReader | undefined
    signal: AbortSignal
  }>,
): Promise<Outcome<readonly PiMaterializedMedia[], MaterializeFailure>> {
  const { request, binding, read, signal } = input
  const media = new Map<string, PiMaterializedMedia>()
  for (const place of mediaPlaces(request)) {
    const { reference } = place
    if (isVideoReference(reference)) continue
    const accepted = binding.mediaLimits(reference)
    if (accepted === null) return { failure: { kind: 'media', reference, reason: 'not-taken' } }
    if (read === undefined) return { failure: absent('media-source-absent') }
    if (isFitPlace(place) || media.has(referenceKey(reference))) continue
    const one = await readOne(read, reference, accepted, signal)
    if (!('ok' in one)) return one
    media.set(referenceKey(reference), one.ok)
  }
  return { ok: [...media.values()] }
}

type GenerationInput = Readonly<{ reference: ContentReference; limits: ModelMediaLimits }>

export function generationInputs(
  binding: Pick<PiGenerationBinding, 'parameters' | 'wire'>,
  parameters: readonly GenerationParameter[],
): readonly GenerationInput[] {
  const inputs = new Map<string, GenerationInput>()
  for (const { name, value } of parameters) {
    const declared = binding.parameters.find(each => each.name === name)?.value
    const wire = binding.wire[name]?.media
    if (typeof value !== 'object' || declared?.kind !== 'media' || wire === undefined) continue
    const edge = { maxWidth: IMAGE_EDGE, maxHeight: IMAGE_EDGE }
    const image = declared.modality === 'image' ? edge : null
    const limits = { mediaTypes: declared.mediaTypes, maxBytes: Number(declared.maxBytes), image }
    for (const reference of value)
      if (!inputs.has(referenceKey(reference)))
        inputs.set(referenceKey(reference), { reference, limits })
  }
  return [...inputs.values()]
}

export async function gatherGenerationMedia(
  inputs: readonly GenerationInput[],
  read: PiMediaReader | undefined,
  signal: AbortSignal,
): Promise<Outcome<readonly PiMaterializedMedia[], MaterializeFailure>> {
  if (inputs.length === 0) return { ok: [] }
  if (read === undefined) return { failure: absent('media-source-absent') }
  const media: PiMaterializedMedia[] = []
  for (const { reference, limits } of inputs) {
    const one = await readOne(read, reference, limits, signal)
    if (!('ok' in one)) return one
    media.push(one.ok)
  }
  return { ok: media }
}

export type ReferredMedium = Readonly<{ mime: string | null; data: string }>
export type MediaView = Readonly<{
  read(block: Referring): ReferredMedium | null
  omitted(block: Referring): string | null
  leaves(block: unknown): boolean
  facts: MediaMeasurementFact[]
  pending: ContentReference[]
  files: ContentReference[]
}>

export type OmittedBlocks = ReadonlySet<ContentBlock>

export function mediaRead(
  media: readonly PiMaterializedMedia[],
  omitted: OmittedBlocks = new Set(),
): MediaView {
  const facts: MediaMeasurementFact[] = []
  const left: ReadonlySet<unknown> = omitted
  return {
    facts,
    pending: [],
    files: [],
    omitted(block) {
      return omitted.has(block) ? omittedTextOf(block) : null
    },
    leaves: block => left.has(block),
    read(block) {
      const read = media.find(each => sameReference(each.reference, block.ref))
      if (read === undefined) return null
      facts.push(read.measurement)
      return { mime: read.mime, data: Buffer.from(read.bytes).toString('base64') }
    },
  }
}

function plannedFact(block: Referring): MediaMeasurementFact | null {
  const { ref, facts: measured } = block
  const head = { reference: ref, bytes: ref.bytes, mediaType: ref.mediaType }
  if (measured?.kind === 'image') {
    const sent = sentSides(measured.widthPixels, measured.heightPixels, IMAGE_EDGE)
    return {
      ...head,
      kind: 'image',
      widthPixels: String(sent.width),
      heightPixels: String(sent.height),
    }
  }
  if (measured?.kind === 'voice')
    return {
      ...head,
      kind: 'voice',
      durationMs: String(measured.durationMs),
      sampleRate: String(measured.sampleRate),
      channels: String(measured.channels),
    }
  return null
}

export function mediaPlanned(
  request: Pick<LlmModelRequest, 'system' | 'messages'>,
  intake: ImageIntake,
): MediaView {
  const images = imagePlaces(request, intake.limits)
  const over = images.slice(0, imagesOverCount(images.length, intake.most))
  return mediaPending(new Set(over.map(image => image.block)))
}

export function mediaPending(over: OmittedBlocks = new Set()): MediaView {
  const facts: MediaMeasurementFact[] = []
  const pending: ContentReference[] = []
  const left: ReadonlySet<unknown> = over
  return {
    facts,
    pending,
    files: [],
    omitted(block) {
      return over.has(block) ? omittedTextOf(block) : null
    },
    leaves: block => left.has(block),
    read(block) {
      if (!pending.some(each => sameReference(each, block.ref))) pending.push(block.ref)
      const fact = plannedFact(block)
      if (fact !== null) facts.push(fact)
      return { mime: null, data: '' }
    },
  }
}

function referredImage(
  block: Referring,
  mediaTypes: readonly string[] | undefined,
  view: MediaView,
): Readonly<{ mime: string; data: string }> | null {
  if (block.kind !== 'image' || mediaTypes === undefined) return null
  const found = view.read(block)
  if (found === null) return null
  const [first] = mediaTypes
  const planned = mediaTypes.includes(block.ref.mediaType) ? block.ref.mediaType : first
  const mime = found.mime ?? planned
  return mime === undefined || !mediaTypes.includes(mime) ? null : { mime, data: found.data }
}

/** The image a block sends, inline or by reference; null when this model cannot be sent the block. */
export function sentImage(
  block: ContentBlock,
  mediaTypes: readonly string[] | undefined,
  view: MediaView,
): Readonly<{ mime: string; data: string }> | null {
  if ('ref' in block) return referredImage(block, mediaTypes, view)
  if (block.kind !== 'image' || !(mediaTypes?.includes(block.mediaType) ?? false)) return null
  return { mime: block.mediaType, data: block.inline }
}

export function sentVoice(
  block: ContentBlock,
  formats: Readonly<Record<string, string>> | undefined,
  view: MediaView,
): Readonly<{ format: string; data: string }> | null {
  if (!('ref' in block) || formats === undefined) return null
  const found = view.read(block)
  if (found === null) return null
  const format = formats[found.mime ?? block.ref.mediaType]
  return format === undefined ? null : { format, data: found.data }
}

export function sentVoiceUrl(
  block: ContentBlock,
  mediaTypes: readonly string[] | undefined,
  view: MediaView,
): Readonly<{ mime: string; data: string }> | null {
  if (!('ref' in block) || block.kind !== 'voice' || mediaTypes === undefined) return null
  const found = view.read(block)
  if (found === null) return null
  const mime = found.mime ?? block.ref.mediaType
  return mediaTypes.includes(mime) ? { mime, data: found.data } : null
}

const EXTENSIONS: Readonly<Record<string, string>> = { 'application/pdf': 'pdf' }

export function sentFile(
  block: ContentBlock,
  file: FileWire | undefined,
  view: MediaView,
): Readonly<{ mime: string; data: string; filename: string }> | null {
  if (!('ref' in block) || file === undefined) return null
  const found = view.read(block)
  if (found === null) return null
  const mime = found.mime ?? block.ref.mediaType
  if (!file.mediaTypes.includes(mime)) return null
  view.files.push(block.ref)
  const extension = EXTENSIONS[mime]
  return {
    mime,
    data: found.data,
    filename: extension === undefined ? block.id : `${block.id}.${extension}`,
  }
}

export function wordsBlock(block: ContentBlock, words: string): ContentBlock {
  return { kind: 'text', id: block.id, visibility: block.visibility, text: words }
}

/** Words a medium was made into and kept apart, read back as words; null for anything else. */
export function sentWords(block: ContentBlock, view: MediaView): string | null {
  if (!('ref' in block) || block.ref.mediaType !== WORDS.prefix) return null
  const found = view.read(block)
  return found === null ? null : Buffer.from(found.data, 'base64').toString('utf8')
}

/** The gateway parses a file the model reads natively only when told so (MD-46). */
export function nativeParsing(view: MediaView): JsonValue | undefined {
  if (view.files.length === 0) return undefined
  return list([object({ id: text('file-parser'), pdf: object({ engine: text('native') }) })])
}
