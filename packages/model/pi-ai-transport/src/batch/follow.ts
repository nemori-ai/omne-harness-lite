// A batch of one is asked how it is doing, to stop, what it cost, or to be forgotten, only at the address its
// submission named. Its reply is read by the decoder of the interface it was written for, as a stream of it is.
import {
  readJsonBytes,
  readJsonText,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/json-text'
import type { FixedModelRequest, ModelFault, Supplier } from '@omne-harness/model-contract'
import type {
  CostLookupAnswer,
  JobAnswer,
  JobCancelAnswer,
  JobDropAnswer,
  JobHandle,
  SentFact,
} from '@omne-harness/model-contract/provider'
import { decimalProduct, plainDecimal } from '../chat-completions/decimal.ts'
import type { EngineEndpoint, RouteAccounting } from '../config.ts'
import type { PiChatBinding, PiResponseDecoder } from '../family.ts'
import type { ExchangeResources } from '../http.ts'
import {
  addressOf,
  failedJob,
  fetchBytes,
  finishedJob,
  refusalOf,
  type Ask,
} from '../job-follow.ts'
import { FRAME_OVERHEAD_BYTES } from '../reply-budget.ts'
import { isLiveSend, sendOf, supplierIndex } from '../send.ts'
import { statusFault, terminationOf } from '../termination.ts'
import { withWords, wordsOfBody } from '../upstream-words.ts'
import { fileUrl, filesOf, resultFile } from './files.ts'
import { eventsOf, itemsOf, membersOf, textOf } from './reply.ts'
import { ONLY_REQUEST } from './submit.ts'

export type BatchRoute = Readonly<{
  /** The host the batch was submitted at; an address elsewhere is not asked. */
  submission: URL
  authorization: string
  /** Where the files of its batches are; null when a batch answers with its results. */
  files: URL | null
  /** What a batch costs of the listed price; null where the batch reports its cost. */
  priceRatio: string | null
  timeoutMs: number
  accounting: RouteAccounting
}>

export type BatchReading = Readonly<{
  endpoint: EngineEndpoint
  limits: JsonLimits
  createDecoder(): PiResponseDecoder<SentFact>
}>

/** How the reply to one request is read: as the interface of its binding writes it, within what the request allows. */
export function readingOf(
  binding: PiChatBinding,
  request: FixedModelRequest,
  supplier: Supplier,
  json: JsonLimits,
  accounting: RouteAccounting,
): BatchReading | null {
  const index = supplierIndex(request, supplier)
  const paired =
    index < 0 ? null : sendOf(binding, request, index, { maxDecisionBytes: undefined, json })
  if (paired === null || !('ok' in paired) || isLiveSend(paired.ok)) return null
  const send = paired.ok
  return {
    endpoint: binding.endpoint,
    limits: send.frameLimits?.json ?? json,
    createDecoder: () => send.createDecoder(accounting),
  }
}

type Members = ReturnType<typeof membersOf>
type Looked =
  | Readonly<{ batch: Members; words: string | null }>
  | Readonly<{ answer: JobAnswer<SentFact>; status: number | null }>

/** What a batch without its results takes as JSON. */
const BATCH_ONLY: JsonLimits = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 256,
  maxMembers: 256,
  maxStringLength: 65_536,
  maxNumberLength: 64,
}
const RUNNING = new Set(['validating', 'in_progress', 'finalizing', 'cancelling'])
const OVER = new Set(['completed', 'failed', 'expired', 'cancelled'])

function askOf(route: BatchRoute, job: JobHandle, limits: JsonLimits): Omit<Ask, 'method'> | null {
  const url = addressOf(job.poll, route.submission.host)
  if (url === null) return null
  return {
    url,
    headers: { authorization: route.authorization, accept: 'application/json' },
    timeoutMs: route.timeoutMs,
    maxBytes: limits.maxBytes + FRAME_OVERHEAD_BYTES,
  }
}

async function look(
  resources: ExchangeResources,
  route: BatchRoute,
  job: JobHandle,
  limits: JsonLimits,
  signal: AbortSignal,
): Promise<Looked> {
  const ask = askOf(route, job, limits)
  if (ask === null)
    return { answer: failedJob('upstream-protocol', 'job-address', null), status: null }
  const got = await fetchBytes(resources, { ...ask, method: 'GET' }, signal)
  if (got.kind === 'failed')
    return { answer: { kind: 'unavailable', diagnostic: got.diagnostic }, status: null }
  const refused = refusalOf(got.status)
  if (refused !== null) return { answer: refused, status: got.status }
  const read = readJsonBytes(got.bytes, { ...limits, maxBytes: ask.maxBytes })
  if (read.kind !== 'ok')
    return { answer: failedJob('upstream-protocol', 'batch-not-json', null), status: null }
  const batch = membersOf(read.value)
  return { batch, words: wordsOfBody(got.bytes.toString('utf8')) ?? firstError(batch) }
}

function firstError(batch: Members): string | null {
  const [first] = itemsOf(membersOf(batch['errors'])['data'])
  return textOf(membersOf(first)['message'])
}

/** The one result of a batch, wherever its provider leaves it; `later` when the file it is in cannot be read now. */
async function resultIn(
  resources: ExchangeResources,
  route: BatchRoute,
  batch: Members,
  limits: JsonLimits,
  signal: AbortSignal,
): Promise<Members | null | 'later'> {
  const file = resultFile(batch)
  if (route.files === null || file === null) return resultOf(itemsOf(batch['results']))
  const got = await fetchBytes(
    resources,
    {
      method: 'GET',
      url: fileUrl(route.files, file, '/content'),
      headers: { authorization: route.authorization, accept: '*/*' },
      timeoutMs: route.timeoutMs,
      maxBytes: limits.maxBytes + FRAME_OVERHEAD_BYTES,
    },
    signal,
  )
  if (got.kind === 'failed' || got.status !== 200) return 'later'
  const maxBytes = limits.maxBytes + FRAME_OVERHEAD_BYTES
  const lines = got.bytes
    .toString('utf8')
    .split('\n')
    .flatMap(line => {
      const read = readJsonText(line, { ...limits, maxBytes })
      return read.kind === 'ok' ? [read.value] : []
    })
  return resultOf(lines)
}

/** An estimate at the listed price, brought down to what a batch costs of it. */
function atBatchPrice(fact: SentFact, ratio: string | null): SentFact {
  if (fact.kind !== 'account' || ratio === null) return fact
  const cost = fact.value.cost.map(item =>
    item.state === 'provisional' ? { ...item, lexeme: decimalProduct(item.lexeme, ratio) } : item,
  )
  return { ...fact, value: { ...fact.value, cost } }
}

/** The facts of one whole reply; a reply its decoder refuses keeps what it gave before, and ends as that failure. */
function factsOf(reading: BatchReading, reply: JsonValue, cost: JsonValue | undefined) {
  const decoder = reading.createDecoder()
  const facts: SentFact[] = []
  const ended = (fault: ModelFault) => {
    const termination = terminationOf({ kind: 'decoder-fault', fault })
    return [...facts, { kind: 'ended' as const, termination }]
  }
  for (const value of eventsOf(reading.endpoint, reply, cost)) {
    const read = decoder.accept({ kind: 'data', value })
    if (!('ok' in read)) return ended(read.failure)
    facts.push(...read.ok)
  }
  const last = decoder.end()
  return 'ok' in last ? [...facts, ...last.ok] : ended(last.failure)
}

function resultOf(results: readonly JsonValue[]): Members | null {
  const own = results.find(result => textOf(membersOf(result)['custom_id']) === ONLY_REQUEST)
  return own === undefined ? null : membersOf(own)
}

function endedAt(fault: ModelFault): JobAnswer<SentFact> {
  return finishedJob([{ kind: 'ended', termination: { kind: 'failed', fault } }])
}

function answerOf(
  reading: BatchReading,
  route: BatchRoute,
  batch: Members,
  result: Members,
): JobAnswer<SentFact> {
  const { status_code, body } = membersOf(result['response'])
  const status = status_code?.kind === 'number' ? Number(status_code.lexeme) : null
  if (status !== null && status >= 200 && status < 300 && body?.kind === 'object')
    return finishedJob(
      factsOf(reading, body, membersOf(batch['usage'])['cost']).map(fact =>
        atBatchPrice(fact, route.priceRatio),
      ),
    )
  const said = [result['error'], membersOf(body)['error']].map(
    each => textOf(membersOf(each)['message']) ?? null,
  )
  const diagnostic = withWords('batch-request-failed', said.find(words => words !== null) ?? null)
  return status === null
    ? failedJob('output-unavailable', diagnostic, null)
    : endedAt(statusFault(status, diagnostic))
}

/** One look at a batch: still going, or its one reply, or why there is none. */
export async function followBatch(
  resources: ExchangeResources,
  route: BatchRoute,
  reading: BatchReading,
  job: JobHandle,
  signal: AbortSignal,
): Promise<JobAnswer<SentFact>> {
  const looked = await look(resources, route, job, reading.limits, signal)
  if ('answer' in looked) return looked.answer
  const { batch, words } = looked
  const state = textOf(batch['status']) ?? ''
  if (RUNNING.has(state)) return { kind: 'running' }
  if (!OVER.has(state)) return failedJob('upstream-protocol', 'batch-status-unknown', null)
  const result = await resultIn(resources, route, batch, reading.limits, signal)
  if (result === 'later') return { kind: 'unavailable', diagnostic: 'batch-result-file' }
  // A batch cancelled late still gives what it had finished; what it had not says only that it was cancelled.
  if (result !== null && (state !== 'cancelled' || result['response']?.kind === 'object'))
    return answerOf(reading, route, batch, result)
  // The results of a completed batch may come a moment after its status.
  if (state === 'completed' && route.files === null && batch['results']?.kind !== 'array')
    return { kind: 'running' }
  if (state === 'cancelled')
    return finishedJob([{ kind: 'ended', termination: { kind: 'interrupted', stop: 'confirmed' } }])
  return failedJob('output-unavailable', withWords(`batch-${state}`, words), null)
}

/** What a batch given up cost in the end; one still going, or that states no cost, is missed this time. */
export async function costOfBatch(
  resources: ExchangeResources,
  route: BatchRoute,
  job: JobHandle,
  limits: JsonLimits,
  signal: AbortSignal,
): Promise<CostLookupAnswer> {
  const looked = await look(resources, route, job, limits, signal)
  if ('answer' in looked) {
    if (looked.answer.kind === 'unavailable') return looked.answer
    return looked.status === 404
      ? { kind: 'missed' }
      : { kind: 'unavailable', diagnostic: `batch-status-${looked.status ?? 'unread'}` }
  }
  const { usage, provider, status } = looked.batch
  const { cost, total_tokens } = membersOf(usage)
  const over = OVER.has(textOf(status) ?? '')
  const unused = total_tokens?.kind === 'number' && Number(total_tokens.lexeme) === 0
  // A provider that states no cost states what was used: nothing used is nothing charged, anything else it never prices.
  const stated = route.priceRatio !== null && over && unused ? '0' : null
  const lexeme = cost?.kind === 'number' ? plainDecimal(cost.lexeme) : stated
  if (lexeme === null) return { kind: route.priceRatio !== null && over ? 'unsupported' : 'missed' }
  const { place, costUnit } = route.accounting
  const served = textOf(provider)
  return {
    kind: 'found',
    cost: [{ state: 'known', lexeme, unit: costUnit, source: 'billable' }],
    place: served === null || served === '' ? place : `${place}/${served}`,
  }
}

async function told(
  resources: ExchangeResources,
  route: BatchRoute,
  method: 'POST' | 'DELETE',
  url: URL,
  signal: AbortSignal,
): Promise<number | null> {
  const headers = {
    authorization: route.authorization,
    accept: 'application/json',
    'content-length': '0',
  }
  const ask: Ask = {
    method,
    url,
    headers,
    timeoutMs: route.timeoutMs,
    maxBytes: FRAME_OVERHEAD_BYTES,
  }
  const got = await fetchBytes(resources, ask, signal)
  return got.kind === 'done' ? got.status : null
}

const taken = (status: number | null): boolean => status !== null && status >= 200 && status < 300

export async function cancelBatch(
  resources: ExchangeResources,
  route: BatchRoute,
  job: JobHandle,
  signal: AbortSignal,
): Promise<JobCancelAnswer> {
  if (job.cancel === null) return 'unsupported'
  const url = addressOf(job.cancel, route.submission.host)
  if (url === null) return 'unavailable'
  return taken(await told(resources, route, 'POST', url, signal)) ? 'requested' : 'unavailable'
}

/** Asks the provider to keep the batch no longer; one it no longer has is gone as well. */
export async function dropBatch(
  resources: ExchangeResources,
  route: BatchRoute,
  job: JobHandle,
  signal: AbortSignal,
): Promise<JobDropAnswer> {
  const url = addressOf(job.poll, route.submission.host)
  if (url === null) return 'unavailable'
  if (route.files !== null) return dropFiles(resources, route, route.files, job, signal)
  return gone(await told(resources, route, 'DELETE', url, signal)) ? 'dropped' : 'unavailable'
}

const gone = (status: number | null): boolean => taken(status) || status === 404

async function dropFiles(
  resources: ExchangeResources,
  route: BatchRoute,
  files: URL,
  job: JobHandle,
  signal: AbortSignal,
): Promise<JobDropAnswer> {
  const looked = await look(resources, route, job, BATCH_ONLY, signal)
  if ('answer' in looked) return looked.status === 404 ? 'dropped' : 'unavailable'
  let every = true
  for (const id of filesOf(looked.batch))
    every = gone(await told(resources, route, 'DELETE', fileUrl(files, id), signal)) && every
  return every ? 'dropped' : 'unavailable'
}
