import type { JsonLimits, JsonValue } from '@omne-harness/json-text'
import {
  embeddingsBlock,
  isFile,
  rankingBlock,
  type EmbeddingAsk,
  type ModelBlock,
  type ModelFault,
  type RerankAsk,
  type TransportFailure,
} from '@omne-harness/model-contract'
import type { CallAccountReport, TransportFact } from '@omne-harness/model-contract/provider'
import { plainDecimal } from '../chat-completions/decimal.ts'
import { bool, finite, list, object, text } from '../chat-completions/json.ts'
import type { FrameLimits, RouteAccounting } from '../config.ts'
import { unreportedCost } from '../cost-lookup.ts'
import type {
  PiEmbeddingBinding,
  PiMaterializedMedia,
  PiRerankBinding,
  PiResponseDecoder,
} from '../family.ts'
import { referenceKey } from '../media-fit.ts'
import type { PiRequestSend } from '../send.ts'
import { answerLimits, readEmbeddings, readRanking, usageOf } from './answers.ts'
import { GATEWAY_ITEMS, itemOnWire, JINA_ITEMS } from './items.ts'

type Codec = Pick<PiRequestSend, 'encode'> &
  Readonly<{
    createDecoder(accounting: RouteAccounting): PiResponseDecoder
    frameLimits: FrameLimits
  }>

const ACCOUNT_EVENT = 'usage'
const BLOCK = '0'

const NOT_ON_THE_WIRE = (reason: string): { failure: TransportFailure } => ({
  failure: { kind: 'invalid', field: 'request/ask', reason },
})
const protocol = (diagnostic: string): ModelFault => ({
  cause: 'upstream-protocol',
  diagnostic,
  upstreamStatus: null,
})

type Usage = CallAccountReport['usage'][number]
function counted(name: string, unit: string, lexeme: string | null): Usage {
  return lexeme === null ? { name, state: 'unknown', unit } : { name, state: 'known', lexeme, unit }
}

function costOf(cost: string | null, accounting: RouteAccounting): CallAccountReport['cost'] {
  if (cost === null) return unreportedCost(accounting)
  const unit = accounting.costUnit
  const lexeme = plainDecimal(cost)
  return lexeme === null
    ? [{ state: 'unknown', unit, source: 'billable' }]
    : [{ state: 'known', lexeme, unit, source: 'billable' }]
}

/** What the upstream counted, in its own unit: an answer billed by the search says no tokens, and none are made up. */
function reportOf(answer: JsonValue, accounting: RouteAccounting): CallAccountReport {
  const { tokens, searches, cost, provider } = usageOf(answer)
  return {
    usage: [
      tokens === null && searches !== null
        ? counted('search', 'search', searches)
        : counted('input', 'token', tokens),
    ],
    cost: costOf(cost, accounting),
    trimmed: { state: 'unknown', unit: 'token' },
    place: provider === null ? accounting.place : `${accounting.place}/${provider}`,
    duration: { state: 'unknown' },
    revision: '1',
  }
}

/** Reads the one body of an answer: all of it as asked, or none of it. */
function decoderOf(
  accounting: RouteAccounting,
  read: (answer: JsonValue) => ModelBlock | null,
): PiResponseDecoder {
  let answered = false
  return {
    accept(frame) {
      if (frame.kind !== 'data' || answered) return { failure: protocol('second-body') }
      const block = read(frame.value)
      if (block?.kind !== 'text') return { failure: protocol('answer-does-not-match') }
      answered = true
      const facts: TransportFact[] = [
        { kind: 'block-open', index: BLOCK, mode: 'append', content: 'text' },
        { kind: 'block-delta', index: BLOCK, delta: block.text },
        { kind: 'block-seal', index: BLOCK, block },
        { kind: 'account', event: ACCOUNT_EVENT, value: reportOf(frame.value, accounting) },
      ]
      return { ok: facts }
    },
    end() {
      if (!answered) return { failure: protocol('no-answer') }
      return { ok: [{ kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }] }
    },
  }
}

const readBy = (media: readonly PiMaterializedMedia[]) =>
  new Map(media.map(each => [referenceKey(each.reference), each]))

const asIs = (fixed: Readonly<Record<string, string | boolean>>) =>
  Object.fromEntries(
    Object.entries(fixed).map(([name, value]) => [
      name,
      typeof value === 'boolean' ? bool(value) : text(value),
    ]),
  )

const whole = (values: readonly (JsonValue | undefined)[]): readonly JsonValue[] | null => {
  const held = values.filter(value => value !== undefined)
  return held.length === values.length ? held : null
}

/** The items one after another, or shared out by the document they are pieces of. */
function shared(items: readonly JsonValue[], documents: readonly string[] | undefined): JsonValue {
  if (documents === undefined) return list(items)
  let from = 0
  return list(
    documents.map(count => {
      const pieces = items.slice(from, from + Number(count))
      from += Number(count)
      return list(pieces)
    }),
  )
}

/** Jina reads a file only as the whole input, not in a list. */
const oneFile = (
  { items: [first, ...more] }: EmbeddingAsk,
  items: readonly JsonValue[],
): JsonValue =>
  more.length === 0 && first.length === 1 && isFile(first[0]) ? items[0]! : list(items)

export function embeddingCodec(
  binding: PiEmbeddingBinding,
  ask: EmbeddingAsk,
  limits: Readonly<{ maxResultBytes: number; json: JsonLimits }>,
): Codec {
  const { supplier, endpoint, purposes, purposeField, fixed } = binding
  const ours = endpoint === 'embeddings-jina'
  const dimensions = ask.dimensions ?? binding.dimensions[0]
  const form = ask.form ?? binding.forms[0]
  const purpose = ask.purpose === undefined ? undefined : purposes[ask.purpose]
  const json = answerLimits(limits.maxResultBytes * 4, limits.json)
  return {
    frameLimits: { maxEventBytes: json.maxBytes, json },
    encode(media) {
      if (ask.purpose !== undefined && purpose === undefined) return NOT_ON_THE_WIRE('purpose')
      const read = readBy(media)
      const items = whole(
        ask.items.map(item => itemOnWire(item, read, ours ? JINA_ITEMS : GATEWAY_ITEMS)),
      )
      if (items === null) return NOT_ON_THE_WIRE('media-not-read')
      const body = object({
        model: text(supplier.model),
        input: ours ? oneFile(ask, items) : shared(items, ask.documents),
        ...(ours
          ? {
              ...(form === 'many'
                ? { return_multivector: bool(true) }
                : { embedding_type: text('base64') }),
              ...(ask.documents === undefined ? {} : { late_chunking: bool(true) }),
            }
          : { encoding_format: text('base64') }),
        ...(dimensions === binding.dimensions[0] ? {} : { dimensions: finite(Number(dimensions)) }),
        ...(purpose === undefined ? {} : { [purposeField]: text(purpose) }),
        ...asIs(fixed),
      })
      return { ok: { body, diagnostics: [], replayPrefix: '', carried: [] } }
    },
    createDecoder: accounting =>
      decoderOf(accounting, answer => {
        const space = { name: binding.space, dimensions }
        const read = readEmbeddings(answer, { items: ask.items.length, space, form })
        return read === null ? null : embeddingsBlock(read)
      }),
  }
}

const ECHO_BYTES = 512
const textBytes = (ask: RerankAsk): number =>
  ask.documents
    .flat()
    .reduce((sum, part) => sum + (part.kind === 'text' ? Buffer.byteLength(part.text) : 0), 0)

export function rerankCodec(
  binding: PiRerankBinding,
  ask: RerankAsk,
  limits: Readonly<{ json: JsonLimits }>,
): Codec {
  const { supplier, endpoint, fixed } = binding
  const ours = endpoint === 'rerank-jina'
  const top = Number(ask.top ?? ask.documents.length)
  // A gateway gives every document back beside its score, whatever it is told: characters a JSON text escapes take six bytes.
  const json = answerLimits(
    limits.json.maxBytes + textBytes(ask) * 6 + ask.documents.length * ECHO_BYTES,
    limits.json,
  )
  return {
    frameLimits: { maxEventBytes: json.maxBytes, json },
    encode(media) {
      const read = readBy(media)
      const wire = ours ? JINA_ITEMS : GATEWAY_RERANK_ITEMS
      const [query, ...documents] = [ask.query, ...ask.documents].map(item =>
        itemOnWire(item, read, wire),
      )
      const held = whole(documents)
      if (query === undefined || held === null) return NOT_ON_THE_WIRE('media-not-read')
      const body = object({
        model: text(supplier.model),
        query: ask.instructions === undefined ? query : instructed(ask.instructions, query),
        documents: list(held),
        ...(ask.top === undefined ? {} : { top_n: finite(top) }),
        ...(ours ? { return_documents: bool(false) } : {}),
        ...asIs(fixed),
      })
      return { ok: { body, diagnostics: [], replayPrefix: '', carried: [] } }
    },
    createDecoder: accounting =>
      decoderOf(accounting, answer => {
        const read = readRanking(answer, { documents: ask.documents.length, top })
        return read === null ? null : rankingBlock(read)
      }),
  }
}

/** The models that take instructions read them before the query, in one text. */
const instructed = (instructions: string, query: JsonValue): JsonValue =>
  query.kind === 'string' ? text(`Instruction: ${instructions}\nQuery: ${query.value}`) : query

/** A document of a gateway's rerank is one object with a text, an image, or both. */
const GATEWAY_RERANK_ITEMS: typeof GATEWAY_ITEMS = {
  words: said => object({ text: text(said) }),
  part: (_medium, uri) => object({ image: text(uri) }),
  item: parts => ({
    kind: 'object',
    entries: parts.flatMap(part => (part.kind === 'object' ? part.entries : [])),
  }),
}
