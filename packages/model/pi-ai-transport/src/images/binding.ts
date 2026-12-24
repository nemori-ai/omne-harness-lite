import { readOwnJson } from '../own-json.ts'
import { createHash } from 'node:crypto'
import type { ContentReference } from '@omne-harness/content-block'
import { writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import {
  generationPairs,
  type GenerationMediaOutput,
  type GenerationParameter,
  type GenerationParameterDeclaration,
  type ModelFault,
  type Supplier,
  type TransportFailure,
} from '@omne-harness/model-contract'
import type { CallAccountReport, SentFact } from '@omne-harness/model-contract/provider'
import { plainDecimal } from '../chat-completions/decimal.ts'
import type { GenerationEndpoint, RouteAccounting } from '../config.ts'
import { PROTOCOLS } from '../config.ts'
import { unreportedCost } from '../cost-lookup.ts'
import type {
  GenerationMediaWire,
  GenerationWireField,
  PiGenerationBinding,
  PiMaterializedMedia,
  PiResponseDecoder,
} from '../family.ts'
import { referenceKey } from '../media-fit.ts'
import type { Outcome } from '@omne-harness/operation-result'
import { recordAdoption, type PiModelRecordHead } from '../family-table.ts'
import { inHand } from '../product-files.ts'
import type { PiMadeFile, PiRequestSend, PiUploads } from '../send.ts'
import { said, statusFault } from '../termination.ts'
import { saysExhausted, wordsOfAnswer } from '../upstream-words.ts'
import type { GenerationRecordData } from './record.ts'
import { transcriptDecoderOf } from './transcript.ts'

const ACCOUNT_EVENT = 'usage'
const COMPLETED = 'image_generation.completed'

export function bindGeneration(
  owner: string,
  record: PiModelRecordHead & GenerationRecordData,
  supplier: Supplier,
  endpoint: GenerationEndpoint,
): PiGenerationBinding {
  const { output, parameters, wire, fixed, usage, framing } = record.generation
  if ((output === 'text') !== (endpoint === 'transcriptions'))
    throw new TypeError(`${record.name} cannot make ${output} on the ${endpoint} interface`)
  return Object.freeze({
    supplier,
    adoption: recordAdoption(owner, record),
    endpoint,
    output,
    parameters,
    wire,
    ...(fixed === undefined ? {} : { fixed }),
    ...(usage === undefined ? {} : { usage }),
    ...(framing === undefined ? {} : { framing }),
    release: async () => {},
  })
}

const protocol = (diagnostic: string): ModelFault => ({
  cause: 'upstream-protocol',
  diagnostic,
  upstreamStatus: null,
})
const NOT_DECLARED: TransportFailure = Object.freeze({
  kind: 'invalid',
  field: 'request/parameters',
  reason: 'not-on-the-wire',
})

type WireValue =
  | string
  | number
  | boolean
  | readonly WireValue[]
  | Readonly<{ [field: string]: WireValue }>
type WireEntry = string | Readonly<Record<string, WireValue>>
type WireObject = Record<string, WireValue>
type Wire = Readonly<WireObject>
const MEDIA_NOT_READ: TransportFailure = Object.freeze({
  kind: 'invalid',
  field: 'request/parameters',
  reason: 'media-not-read',
})

export function answeredWhole(
  binding: PiGenerationBinding,
  parameters: readonly GenerationParameter[],
): boolean {
  return (
    binding.framing === 'whole' ||
    parameters.some(({ name }) => binding.wire[name]?.framing === 'whole')
  )
}

export function mediaOutputOf({
  output,
}: Pick<PiGenerationBinding, 'output'>): GenerationMediaOutput {
  if (output === 'text') throw new TypeError('a binding that makes words has no media product')
  return output
}

function soundOf(wire: GenerationMediaWire, read: PiMaterializedMedia): WireEntry {
  const data = Buffer.from(read.bytes).toString('base64')
  return { data, format: wire.formats?.[read.mime] ?? read.mime }
}

function entryOf(wire: GenerationMediaWire, location: string): WireEntry {
  const kind = wire.entry
  if (kind === 'address' || kind === 'sound') return location
  if (kind === 'input_audio') return { type: kind, input_audio: { data: location } }
  return {
    type: kind,
    [kind]: { url: location },
    ...(wire.frame === undefined ? {} : { frame_type: wire.frame }),
  }
}

export function uploadToken(reference: ContentReference): string {
  return `omne-upload:${createHash('sha256').update(referenceKey(reference)).digest('hex')}`
}

function entriesOf(
  references: readonly ContentReference[],
  wire: GenerationMediaWire,
  media: ReadonlyMap<string, PiMaterializedMedia>,
): Outcome<readonly WireEntry[], TransportFailure> {
  const entries: WireEntry[] = []
  for (const reference of references) {
    const read = media.get(referenceKey(reference))
    if (read === undefined) return { failure: MEDIA_NOT_READ }
    if (wire.entry === 'sound') {
      entries.push(soundOf(wire, read))
      continue
    }
    const location =
      wire.delivery === 'upload'
        ? uploadToken(reference)
        : `data:${read.mime};base64,${Buffer.from(read.bytes).toString('base64')}`
    entries.push(entryOf(wire, location))
  }
  return { ok: entries }
}

export function uploadsOf(
  binding: Pick<PiGenerationBinding, 'wire'>,
  parameters: readonly GenerationParameter[],
): Pick<PiUploads, 'media' | 'made'> | null {
  const puts = (wire: GenerationWireField | undefined) =>
    wire?.media?.delivery === 'upload' || wire?.file !== undefined
  if (!Object.values(binding.wire).some(puts)) return null
  const uploads = new Map<string, ContentReference>()
  const made: PiMadeFile[] = []
  for (const { name, value } of parameters) {
    const wire = binding.wire[name]
    if (typeof value === 'object' && wire?.media?.delivery === 'upload')
      for (const reference of value) uploads.set(referenceKey(reference), reference)
    if (typeof value === 'string' && wire?.file !== undefined) made.push(fileOf(wire.file, value))
  }
  return { media: [...uploads.values()], made }
}

type Said = Readonly<{ text: string } | { media: readonly WireEntry[] }>

function holderOf(body: WireObject, within: readonly string[] = []): WireObject {
  let holder = body
  for (const name of within) {
    const next = (holder[name] ?? {}) as WireObject
    holder[name] = next
    holder = next
  }
  return holder
}

function mediaWritten(
  listed: WireValue | undefined,
  entries: readonly WireEntry[],
  wire: GenerationMediaWire,
): WireValue {
  const [first] = entries
  return wire.single === true && entries.length === 1 && first !== undefined
    ? first
    : [...(Array.isArray(listed) ? listed : []), ...entries]
}

function saidOf(field: GenerationWireField, value: string | boolean | readonly WireEntry[]): Said {
  if (typeof value === 'object')
    return { media: value.map(sound => ({ type: 'input_audio', input_audio: sound }) as WireEntry) }
  return { text: field.lead === undefined ? String(value) : `${field.lead}\n${String(value)}` }
}

function messageOf(binding: PiGenerationBinding, said: ReadonlyMap<string, Said>): WireValue {
  const parts = binding.parameters.flatMap(({ name }) => said.get(name) ?? [])
  const text = parts.flatMap(part => ('text' in part ? [part.text] : [])).join('\n\n')
  const media = parts.flatMap(part => ('media' in part ? part.media : []))
  return media.length === 0 ? text : [{ type: 'text', text }, ...media]
}

const NUMERIC: ReadonlySet<string> = new Set(['integer', 'decimal'])

function fileOf({ mediaType }: Readonly<{ mediaType: string }>, text: string): PiMadeFile {
  const bytes = new TextEncoder().encode(text)
  const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  const reference = {
    storage: 'request',
    key: digest,
    mediaType,
    bytes: String(bytes.byteLength),
    digest,
  }
  return { reference, mime: mediaType, bytes }
}

function plainWritten(
  field: GenerationWireField,
  declared: GenerationParameterDeclaration,
  value: string | boolean,
): WireValue {
  if (field.pairs !== undefined) {
    const [one, other] = field.pairs
    return (generationPairs(String(value)) ?? []).map(pair => ({
      [one]: pair[0],
      [other]: pair[1],
    }))
  }
  if (field.file !== undefined) return uploadToken(fileOf(field.file, String(value)).reference)
  const written = typeof value === 'string' ? (field.values?.[value] ?? value) : value
  const numeric = field.numeric === true || NUMERIC.has(declared.value.kind)
  return numeric && typeof written === 'string' ? Number(written) : written
}

function bodyOf(
  binding: PiGenerationBinding,
  parameters: readonly GenerationParameter[],
  media: ReadonlyMap<string, PiMaterializedMedia>,
): Outcome<Wire, TransportFailure> {
  const body: WireObject = {
    ...binding.fixed,
    ...(binding.endpoint === 'queue' ? {} : { model: binding.supplier.model }),
  }
  const said = new Map<string, Said>()
  for (const { name, value: given } of parameters) {
    const field = binding.wire[name]
    const declared = binding.parameters.find(each => each.name === name)
    if (field === undefined || declared === undefined) return { failure: NOT_DECLARED }
    let value: string | boolean | readonly WireEntry[]
    if (typeof given === 'object') {
      if (field.media === undefined) return { failure: NOT_DECLARED }
      const entries = entriesOf(given, field.media, media)
      if (!('ok' in entries)) return entries
      value = entries.ok
    } else value = given
    if (value !== false) Object.assign(body, field.sets)
    if (binding.endpoint === 'completions-media' && field.field === 'content') {
      said.set(name, saidOf(field, value))
      continue
    }
    for (const within of field.alsoWithin === undefined
      ? [field.within]
      : [field.within, field.alsoWithin]) {
      const holder = holderOf(body, within)
      holder[field.field] =
        typeof value === 'object' && field.media !== undefined
          ? mediaWritten(holder[field.field], value, field.media)
          : plainWritten(field, declared, value as string | boolean)
    }
  }
  if (binding.endpoint === 'images' && !answeredWhole(binding, parameters)) body['stream'] = true
  if (binding.endpoint === 'completions-media') {
    body['stream'] = true
    body['messages'] = [{ role: 'user', content: messageOf(binding, said) }]
  }
  return { ok: body }
}

type Usage = Readonly<{
  prompt_tokens?: unknown
  completion_tokens?: unknown
  cost?: unknown
}>
const count = (value: unknown): string | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : null

function reportOf(usage: Usage | null, accounting: RouteAccounting): CallAccountReport {
  const input = count(usage?.prompt_tokens)
  const output = count(usage?.completion_tokens)
  const lexeme = usage?.cost === undefined ? null : plainDecimal(String(usage.cost))
  return {
    usage: [
      input === null
        ? { name: 'input', state: 'unknown', unit: 'token' }
        : { name: 'input', state: 'known', lexeme: input, unit: 'token' },
      output === null
        ? { name: 'output', state: 'unknown', unit: 'token' }
        : { name: 'output', state: 'known', lexeme: output, unit: 'token' },
    ],
    cost:
      usage?.cost === undefined
        ? unreportedCost(accounting)
        : lexeme === null
          ? [{ state: 'unknown', unit: accounting.costUnit, source: 'billable' }]
          : [{ state: 'known', lexeme, unit: accounting.costUnit, source: 'billable' }],
    trimmed: { state: 'unknown', unit: 'token' },
    place: accounting.place,
    duration: { state: 'unknown' },
    revision: '1',
  }
}

const settled = (usage: Usage | null, accounting: RouteAccounting): readonly SentFact[] => [
  { kind: 'account', event: ACCOUNT_EVENT, value: reportOf(usage, accounting) },
  { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
]
const REFUSES_INPUT = /moderation|policy|safety|invalid|unsupported/u
const FAILS_ITSELF = /rate_limit|overloaded|server|unavailable|timeout/u

function upstreamError(error: Readonly<Record<string, unknown>>): ModelFault {
  const code = String(error['code'] ?? error['type'] ?? '').slice(0, 60)
  const diagnostic = `generation-error ${code}`.trim()
  const words = wordsOfAnswer({ error })
  if (/^[1-5][0-9]{2}$/u.test(code)) return said(statusFault(Number(code), diagnostic), words)
  const cause = REFUSES_INPUT.test(code)
    ? 'input-rejected'
    : FAILS_ITSELF.test(code)
      ? 'upstream-unavailable'
      : 'unclassified'
  const fault = said({ cause, diagnostic, upstreamStatus: null }, words)
  if (saysExhausted(code)) return { ...fault, exhausted: true }
  return code.includes('rate_limit') ? { ...fault, throttled: true } : fault
}
const refusedGeneration: NonNullable<PiResponseDecoder<SentFact>['refused']> = status =>
  status === 400
    ? {
        fault: { cause: 'input-rejected', diagnostic: 'generation-refused', upstreamStatus: '400' },
        at: null,
        reason: 'generation_refused',
      }
    : null

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reads one generation: each completed event, or each image of a whole answer, is a product; the last usage is the account. */
function decoderOf(
  binding: PiGenerationBinding,
  accounting: RouteAccounting,
  whole: boolean,
): PiResponseDecoder<SentFact> {
  let products = 0
  let usage: Usage | null = null
  const productOf = (image: Readonly<Record<string, unknown>>): SentFact | null => {
    const data = image['b64_json']
    if (typeof data !== 'string' || data.length === 0) return null
    const mediaType = typeof image['media_type'] === 'string' ? image['media_type'] : null
    const index = String(products)
    products += 1
    const bytes = inHand(new Uint8Array(Buffer.from(data, 'base64')))
    return { kind: 'product', index, output: mediaOutputOf(binding), mediaType, bytes }
  }
  return {
    accept(frame) {
      if (frame.kind === 'end-marker') return { ok: [] }
      const event: unknown = JSON.parse(writeJsonText(frame.value))
      if (!isRecord(event)) return { failure: protocol('generation-event-not-an-object') }
      if (isRecord(event['error'])) return { failure: upstreamError(event['error']) }
      if (!whole && event['type'] !== COMPLETED) return { ok: [] }
      const data = event['data']
      const images: readonly unknown[] = whole ? (Array.isArray(data) ? data : []) : [event]
      if (isRecord(event['usage'])) usage = event['usage'] as Usage
      const facts: SentFact[] = []
      for (const image of images) {
        const fact = isRecord(image) ? productOf(image) : null
        if (fact === null) return { failure: protocol('generation-image-without-bytes') }
        facts.push(fact)
      }
      return { ok: facts }
    },
    end() {
      if (products === 0) return { failure: protocol('generation-no-product') }
      return {
        ok: [...settled(usage, accounting)],
      }
    },
    refused: refusedGeneration,
  }
}

/** Reads a chat stream that answers in sound: the audio of every part, in the order it came, is one product. */
function soundDecoderOf(
  binding: PiGenerationBinding,
  accounting: RouteAccounting,
  maxProductBytes: number,
): PiResponseDecoder<SentFact> {
  const parts: Buffer[] = []
  let bytes = 0
  let usage: Usage | null = null
  return {
    accept(frame) {
      if (frame.kind === 'end-marker') return { ok: [] }
      const event: unknown = JSON.parse(writeJsonText(frame.value))
      if (!isRecord(event)) return { failure: protocol('generation-event-not-an-object') }
      if (isRecord(event['error'])) return { failure: upstreamError(event['error']) }
      if (isRecord(event['usage'])) usage = event['usage'] as Usage
      const [choice] = Array.isArray(event['choices']) ? event['choices'] : []
      const delta = isRecord(choice) && isRecord(choice['delta']) ? choice['delta'] : {}
      const sound = isRecord(delta['audio']) ? delta['audio']['data'] : undefined
      if (typeof sound !== 'string') return { ok: [] }
      const part = Buffer.from(sound, 'base64')
      bytes += part.byteLength
      if (bytes > maxProductBytes)
        return {
          failure: {
            cause: 'output-unavailable',
            diagnostic: 'product-too-large',
            upstreamStatus: null,
            made: true,
          },
        }
      parts.push(part)
      return { ok: [] }
    },
    end() {
      if (bytes === 0) return { failure: protocol('generation-no-product') }
      const song = inHand(new Uint8Array(Buffer.concat(parts)))
      return {
        ok: [
          {
            kind: 'product',
            index: '0',
            output: mediaOutputOf(binding),
            mediaType: null,
            bytes: song,
          },
          ...settled(usage, accounting),
        ],
      }
    },
    refused: refusedGeneration,
  }
}

/** Reads the answer to a queue submission: the job the upstream accepted, with the addresses to follow it. */
function queueDecoderOf(): PiResponseDecoder<SentFact> {
  let submitted = false
  const address = (value: unknown): string | null => (typeof value === 'string' ? value : null)
  return {
    accept(frame) {
      if (frame.kind === 'end-marker') return { ok: [] }
      if (submitted) return { failure: protocol('queue-second-submission') }
      const event: unknown = JSON.parse(writeJsonText(frame.value))
      if (!isRecord(event)) return { failure: protocol('queue-submission-not-an-object') }
      const id = event['request_id']
      const poll = event['status_url']
      if (typeof id !== 'string' || id === '' || typeof poll !== 'string')
        return { failure: protocol('queue-submission-without-job') }
      submitted = true
      return {
        ok: [
          {
            kind: 'submitted',
            job: {
              id,
              poll,
              result: address(event['response_url']),
              cancel: address(event['cancel_url']),
            },
          },
        ],
      }
    },
    end() {
      return submitted ? { ok: [] } : { failure: protocol('queue-no-submission') }
    },
  }
}

/** Reads the answer to a videos submission: the job the upstream accepted, with the one address it is asked at. */
function videosDecoderOf(): PiResponseDecoder<SentFact> {
  let submitted = false
  return {
    accept(frame) {
      if (frame.kind === 'end-marker') return { ok: [] }
      if (submitted) return { failure: protocol('videos-second-submission') }
      const event: unknown = JSON.parse(writeJsonText(frame.value))
      if (!isRecord(event)) return { failure: protocol('videos-submission-not-an-object') }
      const id = event['id']
      const poll = event['polling_url']
      if (typeof id !== 'string' || id === '' || typeof poll !== 'string')
        return { failure: protocol('videos-submission-without-job') }
      submitted = true
      return {
        ok: [{ kind: 'submitted', job: { id, poll, result: null, cancel: null } }],
      }
    },
    end() {
      return submitted ? { ok: [] } : { failure: protocol('videos-no-submission') }
    },
  }
}

function mediaDecoderOf(
  binding: PiGenerationBinding,
  accounting: RouteAccounting,
): PiResponseDecoder<SentFact> {
  let taken = false
  return {
    accept() {
      return { failure: protocol('media-answer-not-bytes') }
    },
    acceptProduct({ mediaType, files }) {
      if (taken) return { failure: protocol('media-second-product') }
      taken = true
      return {
        ok: [
          {
            kind: 'product',
            index: '0',
            output: mediaOutputOf(binding),
            mediaType,
            bytes: files.read(0),
          },
        ],
      }
    },
    end() {
      if (!taken) return { failure: protocol('media-no-product') }
      return {
        ok: [...settled(null, accounting)],
      }
    },
    refused: refusedGeneration,
  }
}

const productsOf = (parameters: readonly GenerationParameter[]): number =>
  Number(parameters.find(({ name }) => name === 'count')?.value ?? 1)

/** How one generation is written for a binding, and how its events are read back; the frames bound a product. */
export function generationCodec(
  binding: PiGenerationBinding,
  parameters: readonly GenerationParameter[],
  limits: Readonly<{ maxProductBytes: number; json: JsonLimits }>,
  deadlineMs: number,
): Pick<PiRequestSend, 'encode' | 'createDecoder' | 'frameLimits' | 'framing' | 'uploads'> {
  const whole = answeredWhole(binding, parameters)
  const uploads = uploadsOf(binding, parameters)
  // Base64 grows a product by a third; the rest of an event is small beside it. A whole answer holds every product.
  const encoded = 4 * Math.ceil(limits.maxProductBytes / 3)
  const products = whole ? encoded * productsOf(parameters) : encoded
  return {
    encode(media) {
      const body = bodyOf(
        binding,
        parameters,
        new Map(media.map(each => [referenceKey(each.reference), each])),
      )
      if (!('ok' in body)) return body
      const read = readOwnJson(JSON.stringify(body.ok), limits.json)
      if (read.kind !== 'ok')
        return {
          failure: { kind: 'invalid', field: 'request/body', reason: `read-back-${read.kind}` },
        }
      return { ok: { body: read.value, diagnostics: [], replayPrefix: '', carried: [] } }
    },
    ...(whole ? { framing: 'whole' as const } : {}),
    ...(uploads === null ? {} : { uploads: { ...uploads, deadlineMs } }),
    createDecoder: accounting => {
      const framing = PROTOCOLS[binding.endpoint].framing
      if (binding.endpoint === 'transcriptions') return transcriptDecoderOf(accounting)
      if (binding.endpoint === 'completions-media')
        return soundDecoderOf(binding, accounting, limits.maxProductBytes)
      if (framing === 'media') return mediaDecoderOf(binding, accounting)
      if (framing === 'job')
        return binding.endpoint === 'videos' ? videosDecoderOf() : queueDecoderOf()
      return decoderOf(binding, accounting, whole)
    },
    frameLimits: {
      maxEventBytes: products + 65_536,
      json: { ...limits.json, maxBytes: products + 65_536, maxStringLength: encoded },
    },
  }
}
