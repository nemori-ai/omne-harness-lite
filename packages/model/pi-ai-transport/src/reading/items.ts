import type { ContentReference } from '@omne-harness/content-block'
import type { JsonValue } from '@omne-harness/json-text'
import { mediaOf, type ReadingItem, type ReadingPart } from '@omne-harness/model-contract'
import type { ModelMediaLimits } from '@omne-harness/model-contract/provider'
import { list, object, text } from '../chat-completions/json.ts'
import type { PiMaterializedMedia } from '../family.ts'
import { IMAGE_EDGE, referenceKey } from '../media-fit.ts'
import type { ReadingMedia, ReadingMedium } from './binding.ts'

export type MediaInput = Readonly<{ reference: ContentReference; limits: ModelMediaLimits }>
type Read = ReadonlyMap<string, PiMaterializedMedia>
/** How one interface writes a part of an item, and an item of several. */
export type ItemWire = Readonly<{
  part(part: ReadingPart, medium: ReadingMedium, data: string, mime: string): JsonValue
  words(said: string): JsonValue
  item(parts: readonly JsonValue[]): JsonValue
}>

const MEDIA_OF: Readonly<Record<string, ReadingMedium>> = {
  image: 'image',
  audio: 'voice',
  video: 'video',
}
const mediumOf = (mediaType: string): ReadingMedium => MEDIA_OF[mediaType.split('/')[0]!] ?? 'file'

const EDGE = { maxWidth: IMAGE_EDGE, maxHeight: IMAGE_EDGE }

/** The media to read for a send, each once; null where the record says nothing of one. */
export function mediaInputs(
  items: readonly ReadingItem[],
  media: ReadingMedia,
): readonly MediaInput[] | null {
  const inputs = new Map<string, MediaInput>()
  for (const reference of mediaOf(items)) {
    const medium = mediumOf(reference.mediaType)
    const taken = media[medium]
    if (taken === undefined) return null
    const { mediaTypes, maxBytes } = taken
    const limits = { mediaTypes, maxBytes, image: medium === 'image' ? EDGE : null }
    inputs.set(referenceKey(reference), { reference, limits })
  }
  return [...inputs.values()]
}

const dataUri = (mime: string, bytes: Uint8Array): string =>
  `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`

/** An item on the wire: a plain text where it is one, else its parts; undefined where a medium was not read. */
export function itemOnWire(item: ReadingItem, media: Read, wire: ItemWire): JsonValue | undefined {
  const [only, ...more] = item
  if (more.length === 0 && only.kind === 'text') return text(only.text)
  const parts: JsonValue[] = []
  for (const part of item) {
    if (part.kind === 'text') {
      parts.push(wire.words(part.text))
      continue
    }
    const read = media.get(referenceKey(part.ref))
    if (read === undefined) return undefined
    parts.push(wire.part(part, mediumOf(read.mime), dataUri(read.mime, read.bytes), read.mime))
  }
  return wire.item(parts)
}

const GATEWAY_NAMES: Readonly<Record<ReadingMedium, string>> = {
  image: 'image_url',
  voice: 'input_audio',
  video: 'video_url',
  file: 'file',
}
const bare = (uri: string): string => uri.slice(uri.indexOf(',') + 1)
const soundFormat = (mime: string): string => (mime === 'audio/mpeg' ? 'mp3' : mime.split('/')[1]!)

/** The items of a gateway: content parts as a chat has them. */
export const GATEWAY_ITEMS: ItemWire = {
  words: said => object({ type: text('text'), text: text(said) }),
  part(_part, medium, uri, mime) {
    const name = GATEWAY_NAMES[medium]
    const body =
      medium === 'voice'
        ? { data: text(bare(uri)), format: text(soundFormat(mime)) }
        : medium === 'file'
          ? { filename: text('document'), file_data: text(uri) }
          : { url: text(uri) }
    return object({ type: text(name), [name]: object(body) })
  },
  item: parts => object({ content: list(parts) }),
}

const JINA_NAMES: Readonly<Record<ReadingMedium, string>> = {
  image: 'image',
  voice: 'audio',
  video: 'video',
  file: 'pdf',
}

export const JINA_ITEMS: ItemWire = {
  words: said => object({ text: text(said) }),
  part: (_part, medium, uri) => object({ [JINA_NAMES[medium]]: text(uri) }),
  item: parts => (parts.length === 1 ? parts[0]! : object({ content: list(parts) })),
}
