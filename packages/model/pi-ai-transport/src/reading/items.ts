import type { ContentReference } from '@omne-harness/content-block'
import type { JsonValue } from '@omne-harness/json-text'
import { mediaOf, type ReadingItem } from '@omne-harness/model-contract'
import type { ModelMediaLimits } from '@omne-harness/model-contract/provider'
import { list, object, text } from '../chat-completions/json.ts'
import type { PiMaterializedMedia } from '../family.ts'
import { IMAGE_EDGE, referenceKey } from '../media-fit.ts'
import type { ReadingMedia, ReadingMedium } from './binding.ts'

export type MediaInput = Readonly<{ reference: ContentReference; limits: ModelMediaLimits }>
type Read = ReadonlyMap<string, PiMaterializedMedia>
/** How one interface writes a part of an item, and an item of several. */
export type ItemWire = Readonly<{
  /** Whether a list may hold plain texts beside items of parts; where not, one item of parts makes all of them so. */
  mixes: boolean
  part(medium: ReadingMedium, uri: string): JsonValue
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

const isPlain = ([only, ...more]: ReadingItem): boolean => more.length === 0 && only.kind === 'text'

function partsOnWire(item: ReadingItem, media: Read, wire: ItemWire): JsonValue | null {
  const parts: JsonValue[] = []
  for (const part of item) {
    if (part.kind === 'text') {
      parts.push(wire.words(part.text))
      continue
    }
    const read = media.get(referenceKey(part.ref))
    if (read === undefined) return null
    parts.push(wire.part(mediumOf(read.mime), dataUri(read.mime, read.bytes)))
  }
  return wire.item(parts)
}

/** Items on the wire: a plain text where one is no more than that, else its parts; null where a medium was not read. */
export function itemsOnWire(
  items: readonly ReadingItem[],
  media: Read,
  wire: ItemWire,
): readonly JsonValue[] | null {
  const plain = wire.mixes || items.every(isPlain)
  const written: JsonValue[] = []
  for (const item of items) {
    const [first] = item
    const one =
      plain && isPlain(item) && first.kind === 'text'
        ? text(first.text)
        : partsOnWire(item, media, wire)
    if (one === null) return null
    written.push(one)
  }
  return written
}

const GATEWAY_NAMES: Readonly<Record<ReadingMedium, string>> = {
  image: 'image_url',
  voice: 'input_audio',
  video: 'input_video',
  file: 'input_file',
}

/** The items of a gateway: parts named by what they hold, each with its bytes in an address. */
export const GATEWAY_ITEMS: ItemWire = {
  mixes: false,
  words: said => object({ type: text('text'), text: text(said) }),
  part(medium, uri) {
    const name = GATEWAY_NAMES[medium]
    const field = medium === 'image' ? 'url' : 'data'
    return object({ type: text(name), [name]: object({ [field]: text(uri) }) })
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
  mixes: true,
  words: said => object({ text: text(said) }),
  part: (medium, uri) => object({ [JINA_NAMES[medium]]: text(uri) }),
  item: parts => (parts.length === 1 ? parts[0]! : object({ content: list(parts) })),
}
