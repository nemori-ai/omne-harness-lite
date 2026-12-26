import { pipeline } from 'node:stream/promises'
import {
  faultIsTransient,
  type ConnectRetryReason,
  type ModelFault,
} from '@omne-harness/model-contract'
import type {
  ProviderDiagnostic,
  SentFact,
  TransportFact,
  TransportTermination,
} from '@omne-harness/model-contract/provider'
import type { CheckedRoute, FrameLimits } from './config.ts'
import type { ExchangeResources } from './http.ts'
import { openProductFiles } from './product-files.ts'
import type { CarriedState, PiResponseDecoder, Refusal } from './family.ts'
import type { ChatMessageId } from './chat-completions/vocabulary.ts'
import { readProtocolFrames, readWholeBody } from './frames.ts'
import {
  ResponseBodyReadError,
  ResponseBodyStalledError,
  ResponseBodyStoppedError,
  type ExchangeResult,
  type HttpExchange,
  type ResponseHeaders,
} from './http.ts'
import { closeSourceOnEarlyEnd } from './iteration.ts'
import { readSseEvents, SseProtocolError } from './sse.ts'
import { terminationOf, type SendEnd } from './termination.ts'
import { namedFault, sizeFault } from './upstream-codes.ts'
import { wordsOfBody } from './upstream-words.ts'

export type SendInput = Readonly<{
  exchange: HttpExchange
  decoder: PiResponseDecoder<SentFact>
  route: CheckedRoute & Readonly<{ framing: 'events' | 'whole' | 'job' | 'media' }>
  resources?: ExchangeResources
  limits: FrameLimits
  diagnostics: readonly ProviderDiagnostic[]
  carried: readonly CarriedState[]
  onResponseBody?: (() => void) | undefined
  connectRetries?: (() => readonly ConnectRetryReason[]) | undefined
  requestBytes?: number
}>

/** The response header in which the place keeping the account names the request; null where none is known. */
function requestHeaderOf(route: Pick<CheckedRoute, 'accounting'>): string | null {
  return route.accounting.generation?.requestHeader ?? null
}

/** The upstream's identity of the request: only from the response header, never from the stream. */
function requestOf(headers: ResponseHeaders, name: string | null): string | null {
  if (name === null) return null
  const value = headers[name]
  const first = typeof value === 'string' ? value : value?.[0]
  return first === undefined || first === '' ? null : first
}

function* exchangeFacts(input: SendInput, result: ExchangeResult): Generator<SentFact> {
  for (const reason of input.connectRetries?.() ?? []) yield { kind: 'connect-retry', reason }
  if (result.kind === 'ok' || result.kind === 'http-error')
    yield { kind: 'response', request: requestOf(result.headers, requestHeaderOf(input.route)) }
}

export function factsOfSend(input: SendInput): AsyncGenerator<SentFact, void, undefined> {
  const { exchange } = input
  return closeSourceOnEarlyEnd(readSend(input), () => {
    exchange.stop()
    return exchange.stopped
  })
}

export async function* endedBeforeSend(end: SendEnd): AsyncGenerator<SentFact, void, undefined> {
  yield { kind: 'ended', termination: terminationOf(end) }
}

export async function* noFacts(): AsyncGenerator<SentFact, void, undefined> {}

export type Progress = { bodyComplete: boolean }

async function* readSend(input: SendInput): AsyncGenerator<SentFact, void, undefined> {
  const { exchange } = input
  const progress: Progress = { bodyComplete: false }
  let end: SendEnd
  try {
    for (const value of input.diagnostics) yield { kind: 'diagnostic', value }
    end = yield* decodeSend(input, progress)
  } finally {
    if (!progress.bodyComplete) exchange.stop()
    await exchange.stopped
  }
  if (end.kind === 'submitted') return
  yield { kind: 'ended', termination: terminationOf(end) }
}

const UTF8 = new TextDecoder('utf-8', { fatal: false })
const SECONDS = /^\d{1,7}(?:\.\d{1,6})?$/u

function retryAfterOf(headers: ResponseHeaders): string | null {
  const value = headers['retry-after']
  if (typeof value !== 'string' || !SECONDS.test(value.trim())) return null
  return String(Math.ceil(Number(value) * 1000))
}

// Only a body read whole is shown to the engine; the status decides the rest. A refusal of
// reasoning state the request did not carry is an invalid request (T2, fourth row).
function refusalOf(
  decoder: PiResponseDecoder<SentFact>,
  result: Extract<ExchangeResult, { kind: 'http-error' }>,
  carried: readonly CarriedState[],
): Refusal | null {
  if (decoder.refused === undefined || result.errorBody.kind !== 'complete') return null
  const refusal = decoder.refused(result.status, UTF8.decode(result.errorBody.bytes))
  if (refusal?.fault.cause !== 'replay-rejected' || carried.length > 0) return refusal
  return {
    fault: {
      cause: 'input-rejected',
      diagnostic: 'replay-not-carried',
      upstreamStatus: refusal.fault.upstreamStatus,
    },
    at: null,
    reason: refusal.reason,
  }
}

function namedBy(carried: readonly CarriedState[], at: string | null): readonly ChatMessageId[] {
  const named = at === null ? [] : carried.filter(state => state.at === at)
  return [...new Set((named.length > 0 ? named : carried).map(state => state.message))]
}

function* refusedFacts(
  refusal: Refusal | null,
  carried: readonly CarriedState[],
): Generator<SentFact> {
  if (refusal?.fault.cause !== 'replay-rejected') return
  yield {
    kind: 'diagnostic',
    value: { kind: 'replay-refused', path: refusal.at, reason: refusal.reason },
  }
  yield { kind: 'replay-not-accepted', messages: namedBy(carried, refusal.at) }
}

function droppedBy(fact: SentFact, carried: readonly CarriedState[]): readonly ChatMessageId[] {
  if (fact.kind !== 'diagnostic') return []
  const { value } = fact
  if (value.kind !== 'upstream-transformed' || value.type !== 'thinking_dropped') return []
  return [...new Set(carried.filter(state => state.at === value.path).map(state => state.message))]
}

async function* withDrops(
  facts: AsyncGenerator<SentFact, SendEnd, undefined>,
  carried: readonly CarriedState[],
): AsyncGenerator<SentFact, SendEnd, undefined> {
  try {
    for (;;) {
      const next = await facts.next()
      if (next.done === true) return next.value
      yield next.value
      const dropped = droppedBy(next.value, carried)
      if (dropped.length > 0) yield { kind: 'replay-not-accepted', messages: dropped }
    }
  } finally {
    await facts.return({ kind: 'stopped' })
  }
}

// A listener that throws must not change what the transport does with the body.
function beforeBody(input: Pick<SendInput, 'onResponseBody'>): void {
  try {
    input.onResponseBody?.()
  } catch {}
}

async function* decodeSend(
  input: SendInput,
  progress: Progress,
): AsyncGenerator<SentFact, SendEnd, undefined> {
  const { exchange, decoder, route, limits, carried } = input
  const result = await exchange.result
  yield* exchangeFacts(input, result)
  switch (result.kind) {
    case 'stopped':
      return { kind: 'stopped' }
    case 'connect-failed':
      return { kind: 'connect-failed', timeout: result.timeout, sent: exchange.requestMaySent() }
    case 'stalled':
      return STALLED_BEFORE_RESPONSE
    case 'http-error': {
      const refusal = refusalOf(decoder, result, carried)
      yield* refusedFacts(refusal, carried)
      const body = result.errorBody.kind === 'complete' ? UTF8.decode(result.errorBody.bytes) : null
      return {
        kind: 'http-error',
        status: result.status,
        fault:
          refusal?.fault ??
          sizeFault(result.status, body, input.requestBytes) ??
          (body === null ? null : namedFault(result.status, body)),
        words: body === null ? null : wordsOfBody(body),
        retryAfterMs: retryAfterOf(result.headers),
      }
    }
    case 'ok':
      break
    default: {
      const _exhaustive: never = result
      return _exhaustive
    }
  }
  beforeBody(input)
  const body = result.body.claim()
  if (body === undefined) throw new Error('the response body of a new exchange was claimed')
  if (route.framing === 'media')
    return yield* decodeMediaBody({
      body,
      decoder,
      mediaType: mediaTypeOf(result.headers),
      resources: input.resources ?? null,
      url: route.url,
      progress,
    })
  const decoded = decodeBody({
    body,
    decoder,
    url: route.url,
    endMarker: route.endMarker,
    framing: route.framing,
    ...(input.resources === undefined ? {} : { resources: input.resources }),
    limits,
    letGo: () => result.body.letGo(),
    progress,
  })
  return yield* carried.length === 0 ? decoded : withDrops(decoded, carried)
}

function mediaTypeOf(headers: ResponseHeaders): string | null {
  const value = headers['content-type']
  const first = typeof value === 'string' ? value : value?.[0]
  if (first === undefined) return null
  const [type] = first.split(';')
  const named = type?.trim().toLowerCase() ?? ''
  return named === '' ? null : named
}

const NO_PLACE_FOR_PRODUCT: ModelFault = Object.freeze({
  cause: 'output-unavailable',
  diagnostic: 'product-store-absent',
  upstreamStatus: null,
  made: true,
})

export async function* decodeMediaBody(
  input: Readonly<{
    body: AsyncIterable<Uint8Array>
    decoder: PiResponseDecoder<SentFact>
    mediaType: string | null
    resources: ExchangeResources | null
    url: URL
    progress: Progress
  }>,
): AsyncGenerator<SentFact, SendEnd, undefined> {
  const { decoder, mediaType, resources, progress } = input
  if (resources === null) return { kind: 'decoder-fault', fault: NO_PLACE_FOR_PRODUCT }
  const files = await openProductFiles(resources)
  if (files === null) return { kind: 'decoder-fault', fault: NO_PLACE_FOR_PRODUCT }
  try {
    await pipeline(input.body, files.write(0))
  } catch (error) {
    await files.discard()
    if (error instanceof ResponseBodyStoppedError) return { kind: 'stopped' }
    if (error instanceof ResponseBodyStalledError) return STALLED_AFTER_RESPONSE
    if (error instanceof ResponseBodyReadError) return { kind: 'body-lost' }
    throw error
  }
  progress.bodyComplete = true
  if (decoder.acceptProduct === undefined) {
    await files.discard()
    return {
      kind: 'decoder-fault',
      fault: Object.freeze({
        cause: 'upstream-protocol',
        diagnostic: 'media-not-supported',
        upstreamStatus: null,
      }),
    }
  }
  const accepted = decoder.acceptProduct({ into: files.path(0), mediaType, files })
  if (!('ok' in accepted)) {
    await files.discard()
    return { kind: 'decoder-fault', fault: accepted.failure }
  }
  const held: Held = { termination: null, submitted: false }
  for await (const fact of files.facts(accepted.ok)) {
    const fault = yield* passFacts([fact], held, input.url)
    if (fault !== null) return { kind: 'decoder-fault', fault }
  }
  const ending = decoder.end()
  if (!('ok' in ending)) return { kind: 'decoder-fault', fault: ending.failure }
  const fault = yield* passFacts(ending.ok, held, input.url)
  if (fault !== null) return { kind: 'decoder-fault', fault }
  if (held.submitted) return { kind: 'submitted' }
  return { kind: 'decoded', termination: held.termination }
}

export type BodyInput = Readonly<{
  body: AsyncIterable<Uint8Array>
  decoder: PiResponseDecoder<SentFact>
  url: URL
  endMarker: string | null
  framing?: 'events' | 'whole' | 'job' | 'media'
  resources?: ExchangeResources
  mediaType?: string | null
  limits: FrameLimits
  letGo(): void
  progress: Progress
}>

export async function* decodeBody(input: BodyInput): AsyncGenerator<SentFact, SendEnd, undefined> {
  const { decoder } = input
  const held: Held = { termination: null, submitted: false }
  const failed = yield* readBody(input, held)
  if (failed !== null) {
    yield* settleAfterFailure(decoder)
    return yield* cutOff(decoder, failed)
  }
  const ending = decoder.end()
  if (!('ok' in ending))
    return yield* cutOff(decoder, { kind: 'decoder-fault', fault: ending.failure })
  const fault = yield* passFacts(ending.ok, held, input.url)
  if (fault !== null) return { kind: 'decoder-fault', fault }
  if (held.submitted) return { kind: 'submitted' }
  return { kind: 'decoded', termination: held.termination }
}

// Only a fault that passes leaves a reply its consumer goes on from.
async function* cutOff(
  decoder: PiResponseDecoder<SentFact>,
  failed: SendEnd,
): AsyncGenerator<SentFact, SendEnd, undefined> {
  const end = terminationOf(failed)
  if (end.kind === 'failed' && faultIsTransient(end.fault.cause)) yield* decoder.cutOff?.() ?? []
  return failed
}

async function* readBody(
  input: BodyInput,
  held: Held,
): AsyncGenerator<SentFact, SendEnd | null, undefined> {
  const { body, decoder, endMarker, limits, progress } = input
  const frames =
    input.framing === 'whole' || input.framing === 'job'
      ? readWholeBody(body, limits.json)
      : readProtocolFrames(
          readSseEvents(
            body,
            limits.maxEventBytes,
            decoder.frameDropped === undefined ? 'fail' : 'skip',
          ),
          { endMarker, json: limits.json },
        )
  try {
    for await (const frame of frames) {
      if (!('ok' in frame)) return { kind: 'frame-failed', reason: frame.failure }
      const accepted =
        frame.ok.kind === 'dropped' ? decoder.frameDropped?.() : decoder.accept(frame.ok)
      if (accepted === undefined) return { kind: 'sse-failed', reason: 'event-too-large' }
      if (!('ok' in accepted)) return { kind: 'decoder-fault', fault: accepted.failure }
      const fault = yield* passFacts(accepted.ok, held, input.url)
      if (fault !== null) return { kind: 'decoder-fault', fault }
      if (held.submitted || frame.ok.kind === 'end-marker') {
        input.letGo()
        break
      }
    }
  } catch (error) {
    if (error instanceof ResponseBodyStoppedError) return { kind: 'stopped' }
    if (error instanceof ResponseBodyStalledError) return STALLED_AFTER_RESPONSE
    if (error instanceof ResponseBodyReadError) return { kind: 'body-lost' }
    if (error instanceof SseProtocolError) return { kind: 'sse-failed', reason: error.reason }
    throw error
  }
  progress.bodyComplete = true
  return null
}

async function* settleAfterFailure(
  decoder: PiResponseDecoder<SentFact>,
): AsyncGenerator<SentFact, void, undefined> {
  const settled = decoder.end()
  if (!('ok' in settled)) return
  for (const fact of settled.ok) if (fact.kind !== 'ended') yield fact
}

type Held = { termination: TransportTermination | null; submitted: boolean }

const JOB_HANDLE_FAULT: ModelFault = Object.freeze({
  cause: 'upstream-protocol',
  diagnostic: 'job-handle',
  upstreamStatus: null,
})

function jobFault(job: Extract<TransportFact, { kind: 'submitted' }>['job'], url: URL): boolean {
  if (!isObject(job) || typeof job.id !== 'string' || job.id === '') return true
  for (const address of [job.poll, job.result, job.cancel]) {
    if (address === null) continue
    if (typeof address !== 'string') return true
    let parsed: URL
    try {
      parsed = new URL(address)
    } catch {
      return true
    }
    if (parsed.protocol !== 'https:' || parsed.host !== url.host) return true
  }
  return typeof job.poll !== 'string'
}

function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function* passFacts(
  facts: readonly SentFact[],
  held: Held,
  url: URL,
): AsyncGenerator<SentFact, ModelFault | null, undefined> {
  for (const fact of facts) {
    if (fact.kind === 'submitted') {
      if (held.submitted || held.termination !== null) return SECOND_TERMINATION
      if (jobFault(fact.job, url)) return JOB_HANDLE_FAULT
      held.submitted = true
      yield fact
      continue
    }
    if (fact.kind !== 'ended') {
      yield fact
      continue
    }
    if (held.termination !== null || held.submitted) return SECOND_TERMINATION
    held.termination = fact.termination
  }
  return null
}

const STALLED_BEFORE_RESPONSE: SendEnd = Object.freeze({
  kind: 'decoder-fault',
  fault: Object.freeze({
    cause: 'upstream-unavailable',
    diagnostic: 'stream-stall',
    upstreamStatus: null,
  }),
})

const STALLED_AFTER_RESPONSE: SendEnd = Object.freeze({
  kind: 'decoder-fault',
  fault: Object.freeze({ cause: 'stream-lost', diagnostic: 'stream-stall', upstreamStatus: null }),
})

const SECOND_TERMINATION: ModelFault = Object.freeze({
  cause: 'upstream-protocol',
  diagnostic: 'decoder-ended-twice',
  upstreamStatus: null,
})
