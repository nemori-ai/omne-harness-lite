import { readOwnJson } from '../own-json.ts'
import { createHash } from 'node:crypto'
import type { ContentReference } from '@omne-harness/content-block'
import { writeJsonText, type JsonLimits } from '@omne-harness/json-text'
import type {
  GenerationMediaOutput,
  GenerationParameter,
  ModelFault,
  Supplier,
  TransportFailure,
} from '@omne-harness/model-contract'
import type { CallAccountReport, SentFact } from '@omne-harness/model-contract/provider'
import { plainDecimal } from '../chat-completions/decimal.ts'
import type { GenerationEndpoint, RouteAccounting } from '../config.ts'
import { PROTOCOLS } from '../config.ts'
import { unreportedCost } from '../cost-lookup.ts'
import type {
  GenerationMediaWire,
  PiGenerationBinding,
  PiMaterializedMedia,
  PiResponseDecoder,
} from '../family.ts'
import { referenceKey } from '../media-fit.ts'
import type { Outcome } from '@omne-harness/operation-result'
import { recordAdoption, type PiModelRecordHead } from '../family-table.ts'
import { inHand } from '../product-files.ts'
import type { PiRequestSend } from '../send.ts'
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

type WireEntry = string | Readonly<Record<string, string | Readonly<Record<string, string>>>>
type WireValue = string | number | boolean | WireEntry | readonly WireEntry[]
type Wire = Readonly<Record<string, WireValue>>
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
    parameters.some(
      ({ name, value }) =>
        typeof value === 'object' && binding.wire[name]?.media?.framing === 'whole',
    )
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
  const kind = wire.entry ?? 'image_url'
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
): readonly ContentReference[] | null {
  if (!Object.values(binding.wire).some(wire => wire?.media?.delivery === 'upload')) return null
  const uploads = new Map<string, ContentReference>()
  for (const { name, value } of parameters)
    if (typeof value === 'object' && binding.wire[name]?.media?.delivery === 'upload')
      for (const reference of value) uploads.set(referenceKey(reference), reference)
  return [...uploads.values()]
}

function bodyOf(
  binding: PiGenerationBinding,
  parameters: readonly GenerationParameter[],
  media: ReadonlyMap<string, PiMaterializedMedia>,
): Outcome<Wire, TransportFailure> {
  const body: Record<string, WireValue> = {
    ...binding.fixed,
    ...(binding.endpoint === 'queue' ? {} : { model: binding.supplier.model }),
  }
  const said = new Map<string, string>()
  for (const { name, value } of parameters) {
    const field = binding.wire[name]
    const declared = binding.parameters.find(each => each.name === name)
    if (field === undefined || declared === undefined) return { failure: NOT_DECLARED }
    if (binding.endpoint === 'completions-media' && field.field === 'content') {
      if (typeof value === 'object') return { failure: NOT_DECLARED }
      said.set(name, field.lead === undefined ? String(value) : `${field.lead}\n${String(value)}`)
      continue
    }
    if (typeof value === 'object') {
      if (field.media === undefined) return { failure: NOT_DECLARED }
      const entries = entriesOf(value, field.media, media)
      if (!('ok' in entries)) return entries
      const [first] = entries.ok
      if (field.media.single === true && entries.ok.length === 1 && first !== undefined) {
        body[field.field] = first
        continue
      }
      const listed = body[field.field]
      body[field.field] = [...(Array.isArray(listed) ? listed : []), ...entries.ok]
      continue
    }
    const written = typeof value === 'string' ? (field.values?.[value] ?? value) : value
    body[field.field] =
      (field.numeric === true || declared.value.kind === 'integer') && typeof written === 'string'
        ? Number(written)
        : written
  }
  if (binding.endpoint === 'images' && !answeredWhole(binding, parameters)) body['stream'] = true
  if (binding.endpoint === 'completions-media') {
    const parts = binding.parameters.flatMap(({ name }) => said.get(name) ?? [])
    body['stream'] = true
    body['messages'] = [{ role: 'user', content: parts.join('\n\n') }]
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
const upstreamError = (error: Readonly<Record<string, unknown>>): ModelFault => ({
  cause: 'upstream-unavailable',
  diagnostic: `generation-error ${String(error['code'] ?? '')}`.trim(),
  upstreamStatus: null,
})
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

/** How one generation is written for a binding, and how its events are read back; the frames bound a product. */
export function generationCodec(
  binding: PiGenerationBinding,
  parameters: readonly GenerationParameter[],
  limits: Readonly<{ maxProductBytes: number; json: JsonLimits }>,
  deadlineMs: number,
): Pick<PiRequestSend, 'encode' | 'createDecoder' | 'frameLimits' | 'framing' | 'uploads'> {
  const whole = answeredWhole(binding, parameters)
  const uploads = uploadsOf(binding, parameters)
  // Base64 grows a product by a third; the rest of an event is small beside it.
  const encoded = 4 * Math.ceil(limits.maxProductBytes / 3)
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
    ...(uploads === null ? {} : { uploads: { media: uploads, deadlineMs } }),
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
      maxEventBytes: encoded + 65_536,
      json: { ...limits.json, maxBytes: encoded + 65_536, maxStringLength: encoded },
    },
  }
}
