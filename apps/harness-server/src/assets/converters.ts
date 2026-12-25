import { createHash } from 'node:crypto'
import { officialAssetRef, readBodyText, type JsonValue } from '@omne-harness/assets'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  CONVERTER_CATEGORY,
  parseConverterBody,
  type ConverterLayers,
} from '@omne-harness/media-adapters'
import { officialItem } from './official-holdings.ts'

const RELEASE_CONVERTER_TEXTS: readonly string[] = [
  '{"kind":"voice","engine":"voice.transcribe","parameters":{},"egress":{"kind":"remote","destination":"openrouter.ai"}}',
  '{"kind":"application-pdf","engine":"pdf.extract-text","parameters":{},"egress":{"kind":"in-process"}}',
  '{"kind":"video","engine":"video.transcribe","parameters":{},"egress":{"kind":"remote","destination":"openrouter.ai"}}',
]
/** The definition whose engine reads with the video decoder: brought only where the release has one. */
const NEEDS_DECODER = 'video'

const BODY_LIMITS = {
  maxBytes: 4096,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 32,
  maxStringLength: 512,
  maxNumberLength: 20,
}

export type ReleaseConverter = Readonly<{ name: string; version: string; body: JsonValue }>

function readConverter(text: string): ReleaseConverter {
  const read = readBodyText(text, BODY_LIMITS)
  if (read.kind !== 'ok') throw new Error(`a release converter is not a document: ${read.kind}`)
  const parsed = parseConverterBody(read.value)
  if (!('ok' in parsed)) throw new Error(`a release converter is refused: ${parsed.failure}`)
  const version = createHash('sha256').update(text, 'utf8').digest('hex')
  return { name: parsed.ok.kind, version, body: read.value }
}

let converters: readonly ReleaseConverter[] | undefined

/** The converter definitions the release carries, read and judged once. */
export function releaseConverters(): readonly ReleaseConverter[] {
  converters ??= Object.freeze(RELEASE_CONVERTER_TEXTS.map(readConverter))
  return converters
}

/** The release's converters as the items its row brings on the point of the category; video only with a decoder. */
export function officialConverterItems(decoder: boolean) {
  return releaseConverters()
    .filter(({ name }) => decoder || name !== NEEDS_DECODER)
    .map(({ name, version, body }) => ({
      name,
      item: officialItem(CONVERTER_CATEGORY, name, version),
      body,
    }))
}

const byRef = (asset: string) =>
  releaseConverters().find(item => officialAssetRef(CONVERTER_CATEGORY, item.name) === asset)

/** The body of an official converter candidate; undefined for any other. */
export function officialConverterBody(asset: string): JsonValue | undefined {
  return byRef(asset)?.body
}

/** Where the layers of one tenant's converter definitions are read; undefined while they cannot be read. */
export type ConverterLayersOf = (
  asker: Readonly<{ tenant: TenantId }>,
) => Promise<
  Readonly<{ sources: ConverterLayers['sources']; body: ConverterLayers['body'] }> | undefined
>

/** The layers a tenant's converter definitions are evaluated over: a release converter's body is its own, any other is read as the layers read it (a version, or a value inside a plugin's package). */
export function converterLayersOf(layersOf: ConverterLayersOf) {
  return async (tenant: TenantId): Promise<ConverterLayers | undefined> => {
    const layers = await layersOf({ tenant })
    if (layers === undefined) return undefined
    return {
      sources: layers.sources,
      body: async candidate => officialConverterBody(candidate.asset) ?? layers.body(candidate),
    }
  }
}
