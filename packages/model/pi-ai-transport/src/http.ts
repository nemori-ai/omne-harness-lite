import type { ClientRequest, IncomingHttpHeaders, IncomingMessage } from 'node:http'
import { request, type Agent } from 'node:https'
import type { Socket } from 'node:net'
import type { ConnectionCapacity, ConnectionReservation, ConsumedSeat } from './capacity.ts'
import type { IsolatedDiagnostics } from './diagnostics.ts'
import { closeSourceOnEarlyEnd } from './iteration.ts'
import { isPositiveInteger, isTimerDuration } from './limits.ts'
import { CONNECTION_CANCEL } from './pool-agent.ts'

export type TlsOptions = Readonly<{ ca: string | Buffer }>

export type InFlightExchange = Pick<HttpExchange, 'stop' | 'stopped'>

export interface ExchangeResources {
  readonly agent: Agent
  readonly tls: TlsOptions | undefined
  readonly diagnostics: IsolatedDiagnostics
  readonly inFlight: Set<InFlightExchange>
  readonly closed: boolean
  readonly capacity: Pick<ConnectionCapacity, 'owns'>
}

export type ExchangeInput = Readonly<{
  url: URL
  headers: Readonly<Record<string, string>>
  body: Uint8Array
  reservation: ConnectionReservation
  connectTimeoutMs: number | null
  streamStallTimeoutMs?: number | undefined
  maxErrorBodyBytes: number
}>

export type ExchangeRefusal =
  | 'resources-closed'
  | 'reservation-unusable'
  | 'cancelled'
  | 'invalid-url'
  | 'invalid-header'
  | 'invalid-body'
  | 'invalid-limit'

export type ExchangeStart =
  | Readonly<{ kind: 'started'; exchange: HttpExchange }>
  | Readonly<{ kind: 'refused'; reason: ExchangeRefusal }>

export type ResponseHeaders = Readonly<Record<string, string | readonly string[]>>

export interface ResponseBody {
  claim(): AsyncIterable<Uint8Array> | undefined
  /** The protocol ended inside the body: the exchange is over for its owner, and what is left is read and dropped, within bounds. */
  letGo(): void
}

export type ErrorBody =
  | Readonly<{ kind: 'complete'; bytes: Uint8Array }>
  | Readonly<{ kind: 'too-large' }>
  | Readonly<{ kind: 'read-failed' }>

export type ExchangeResult =
  | Readonly<{ kind: 'ok'; status: number; headers: ResponseHeaders; body: ResponseBody }>
  | Readonly<{ kind: 'http-error'; status: number; headers: ResponseHeaders; errorBody: ErrorBody }>
  | Readonly<{ kind: 'connect-failed'; timeout: boolean }>
  | Readonly<{ kind: 'stopped'; responded: boolean }>
  | Readonly<{ kind: 'stalled' }>

export interface HttpExchange {
  readonly result: Promise<ExchangeResult>
  stop(): void
  readonly stopped: Promise<void>
  requestMaySent(): boolean
}

export class ResponseBodyStoppedError extends Error {
  constructor() {
    super('the exchange was stopped before the response body reached its end')
    this.name = 'ResponseBodyStoppedError'
  }
}

export class ResponseBodyStalledError extends Error {
  constructor() {
    super('no response byte came within the stream stall timeout')
    this.name = 'ResponseBodyStalledError'
  }
}

export class ResponseBodyReadError extends Error {
  constructor(cause: unknown) {
    super('the response body ended before its end', { cause })
    this.name = 'ResponseBodyReadError'
  }
}

export function startExchange(
  resources: ExchangeResources,
  input: ExchangeInput,
  signal: AbortSignal,
): ExchangeStart {
  try {
    return begin(resources, input, signal)
  } catch (error) {
    returnIfHeld(resources, input)
    throw error
  }
}

function begin(
  resources: ExchangeResources,
  input: ExchangeInput,
  signal: AbortSignal,
): ExchangeStart {
  if (!(signal instanceof AbortSignal)) throw new TypeError('signal must be an AbortSignal')
  const refusal = refusalOf(resources, input, signal)
  if (refusal !== undefined) {
    returnIfHeld(resources, input)
    return { kind: 'refused', reason: refusal }
  }
  const consumed = input.reservation.consume()
  if (!('ok' in consumed)) return { kind: 'refused', reason: 'reservation-unusable' }
  return { kind: 'started', exchange: runExchange(resources, input, signal, consumed.ok) }
}

function returnIfHeld(resources: ExchangeResources, input: ExchangeInput): void {
  try {
    const { reservation } = input
    if (resources.capacity.owns(reservation)) reservation.release()
  } catch {}
}

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/
const HEADER_VALUE = /^[\x20-\x7e]*$/

function refusalOf(
  resources: ExchangeResources,
  input: ExchangeInput,
  signal: AbortSignal,
): ExchangeRefusal | undefined {
  if (resources.closed) return 'resources-closed'
  if (signal.aborted) return 'cancelled'
  if (!isPlainHttpsUrl(input.url)) return 'invalid-url'
  if (!isHeaderRecord(input.headers)) return 'invalid-header'
  if (!(input.body instanceof Uint8Array)) return 'invalid-body'
  if (!isPositiveInteger(input.maxErrorBodyBytes)) return 'invalid-limit'
  if (input.connectTimeoutMs !== null && !isTimerDuration(input.connectTimeoutMs))
    return 'invalid-limit'
  if (input.streamStallTimeoutMs !== undefined && !isTimerDuration(input.streamStallTimeoutMs))
    return 'invalid-limit'
  if (!resources.capacity.owns(input.reservation)) return 'reservation-unusable'
  return undefined
}

export function isPlainHttpsUrl(url: unknown): url is URL {
  return isPlainUrl(url, 'https:')
}

export function isPlainWssUrl(url: unknown): url is URL {
  return isPlainUrl(url, 'wss:')
}

function isPlainUrl(url: unknown, protocol: string): url is URL {
  return (
    url instanceof URL &&
    url.protocol === protocol &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === ''
  )
}

function isHeaderRecord(value: unknown): value is Readonly<Record<string, string>> {
  return isObject(value) && !Array.isArray(value) && Object.entries(value).every(isValidHeader)
}

function isValidHeader([name, value]: readonly [string, unknown]): boolean {
  return HEADER_NAME.test(name) && typeof value === 'string' && HEADER_VALUE.test(value)
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

const LEFT_BYTES = 65_536
const LEFT_MS = 1_000

type Phase =
  | Readonly<{ kind: 'requesting' }>
  | Readonly<{ kind: 'responding' }>
  | Readonly<{ kind: 'let-go' }>
  | Readonly<{ kind: 'reading-error'; status: number; headers: ResponseHeaders }>
  | Readonly<{ kind: 'concluding'; outcome: ExchangeResult }>
  | Readonly<{ kind: 'stopping'; responded: boolean }>
  | Readonly<{ kind: 'defective'; error: Error }>
  | Readonly<{ kind: 'closed' }>

type OpenHandle = 'request' | 'response' | 'error-body'

type LocalEnd = 'stop' | 'stall'

function runExchange(
  resources: ExchangeResources,
  input: ExchangeInput,
  signal: AbortSignal,
  seat: ConsumedSeat,
): HttpExchange {
  const { diagnostics } = resources
  const result = deferred<ExchangeResult>()
  const stopped = deferred<void>()
  const closed = deferred<void>()
  const open = new Set<OpenHandle>(['request'])
  let phase: Phase = { kind: 'requesting' }
  let response: IncomingMessage | undefined
  let clearConnectTimeout: () => void = noop
  const stalling = resettable(input.streamStallTimeoutMs, onStall)
  const leaving = resettable(LEFT_MS, destroyConnection)
  let watchedSocket: Socket | undefined
  const connecting = new AbortController()
  let localEnd: LocalEnd | undefined
  let req: ClientRequest
  /** Set once the request may have been written to a connected socket; it never goes back. */
  let requestMaySent = false

  const handle: HttpExchange = {
    result: result.promise,
    stop: () => {
      if (phase.kind !== 'let-go') stop()
    },
    stopped: stopped.promise,
    requestMaySent: () => requestMaySent,
  }

  try {
    const options = {
      method: 'POST',
      agent: resources.agent,
      ...(resources.tls === undefined ? {} : { ca: resources.tls.ca }),
      headers: { ...input.headers, 'content-length': String(input.body.byteLength) },
      [CONNECTION_CANCEL]: connecting.signal,
    }
    req = request(input.url, options)
    req.on('error', noop)
    req.end(input.body)
  } catch (error) {
    seat.release()
    throw error
  }
  // The pool hands the socket, the response and the close over on later ticks, never here.
  startConnectTimeout()
  stalling.set()
  req.once('socket', onSocket)
  req.once('response', onResponse)
  req.once('close', onRequestClose)
  signal.addEventListener('abort', stop, { once: true })
  const inFlight: InFlightExchange = { stop, stopped: closed.promise }
  resources.inFlight.add(inFlight)
  diagnostics.emit({ kind: 'exchange-started', level: 'info' })
  return handle

  function startConnectTimeout(): void {
    if (input.connectTimeoutMs === null) return
    const timer = setTimeout(onConnectTimeout, input.connectTimeoutMs)
    clearConnectTimeout = () => {
      clearTimeout(timer)
      clearConnectTimeout = noop
    }
  }

  function onSocket(socket: Socket): void {
    watchBytes(socket)
    if (!socket.connecting) {
      requestMaySent = true
      clearConnectTimeout()
      return
    }
    const clearTimer = clearConnectTimeout
    const clear = (): void => {
      socket.removeListener('secureConnect', clear)
      clearTimer()
    }
    socket.once('secureConnect', () => {
      requestMaySent = true
    })
    socket.once('secureConnect', clear)
    clearConnectTimeout = clear
  }

  function watchBytes(socket: Socket): void {
    if (input.streamStallTimeoutMs === undefined || phase.kind === 'closed') return
    watchedSocket = socket
    socket.on('data', onBytes)
  }

  function onBytes(): void {
    if (
      phase.kind === 'requesting' ||
      phase.kind === 'responding' ||
      phase.kind === 'reading-error'
    )
      stalling.set()
  }

  function onStall(): void {
    if (localEnd !== undefined || response?.complete === true) return
    if (response !== undefined && response.readableLength > 0) {
      stalling.set()
      return
    }
    stallIn(phase)
  }

  function stallIn(current: Phase): void {
    switch (current.kind) {
      case 'requesting':
        localEnd = 'stall'
        phase = { kind: 'concluding', outcome: { kind: 'stalled' } }
        return destroyRequest()
      case 'responding':
      case 'reading-error':
        localEnd = 'stall'
        return destroyConnection()
      case 'let-go':
      case 'concluding':
      case 'stopping':
      case 'defective':
      case 'closed':
        return
      default: {
        const _exhaustive: never = current
        return _exhaustive
      }
    }
  }

  function onConnectTimeout(): void {
    if (phase.kind !== 'requesting') return
    phase = { kind: 'concluding', outcome: { kind: 'connect-failed', timeout: true } }
    diagnostics.emit({ kind: 'connect-failed', level: 'error' })
    destroyRequest()
  }

  function onResponse(res: IncomingMessage): void {
    clearConnectTimeout()
    response = res
    open.add('response')
    res.on('error', noop)
    res.once('close', onResponseClose)
    if (phase.kind !== 'requesting') {
      res.destroy()
      return
    }
    const status = res.statusCode
    if (status === undefined) {
      fail(new Error('client response without a status code'))
      return
    }
    const headers = copyHeaders(res.headers)
    if (status >= 200 && status < 300) {
      phase = { kind: 'responding' }
      result.resolve({
        kind: 'ok',
        status,
        headers,
        body: createBody(res, { localEnd: () => localEnd, letGo, leftEarly }),
      })
      return
    }
    phase = { kind: 'reading-error', status, headers }
    open.add('error-body')
    readErrorBody(res, input.maxErrorBodyBytes, destroyConnection).then(onErrorBodyRead, fail)
  }

  function onErrorBodyRead(errorBody: ErrorBody): void {
    if (phase.kind === 'reading-error') {
      const { status, headers } = phase
      phase = { kind: 'concluding', outcome: { kind: 'http-error', status, headers, errorBody } }
      if (errorBody.kind === 'too-large')
        diagnostics.emit({ kind: 'error-body-too-large', level: 'error' })
    }
    open.delete('error-body')
    finishIfClosed()
  }

  function onRequestClose(): void {
    if (phase.kind === 'requesting') {
      phase = { kind: 'concluding', outcome: { kind: 'connect-failed', timeout: false } }
      diagnostics.emit({ kind: 'connect-failed', level: 'error' })
    }
    open.delete('request')
    finishIfClosed()
  }

  function onResponseClose(): void {
    open.delete('response')
    finishIfClosed()
  }

  /** A response that already came whole ends by itself, and its owner sees it end. */
  function letGo(): void {
    if (phase.kind !== 'responding' || localEnd !== undefined || response?.complete === true) return
    phase = { kind: 'let-go' }
    stalling.clear()
    signal.removeEventListener('abort', stop)
    leaving.set()
    stopped.resolve()
  }

  function leftEarly(stream: IncomingMessage): void {
    if (localEnd === undefined && (stream.complete || phase.kind === 'let-go'))
      dropRest(stream, destroyConnection)
    else stream.destroy()
  }

  function stop(): void {
    if (localEnd === 'stall') return
    switch (phase.kind) {
      case 'requesting':
        phase = { kind: 'stopping', responded: false }
        break
      case 'reading-error':
        phase = { kind: 'stopping', responded: true }
        break
      case 'concluding':
        phase = { kind: 'stopping', responded: phase.outcome.kind === 'http-error' }
        break
      case 'responding':
      case 'let-go':
        break
      case 'stopping':
      case 'defective':
      case 'closed':
        return
      default: {
        const _exhaustive: never = phase
        return _exhaustive
      }
    }
    localEnd ??= 'stop'
    stalling.clear()
    destroyConnection()
  }

  function fail(error: unknown): void {
    if (phase.kind === 'closed' || phase.kind === 'defective') return
    phase = { kind: 'defective', error: error instanceof Error ? error : new Error(String(error)) }
    open.delete('error-body')
    destroyConnection()
    finishIfClosed()
  }

  function destroyConnection(): void {
    response?.destroy()
    destroyRequest()
  }

  function destroyRequest(): void {
    connecting.abort()
    req.destroy()
  }

  function finishIfClosed(): void {
    if (open.size > 0 || phase.kind === 'closed') return
    const final = phase
    phase = { kind: 'closed' }
    clearConnectTimeout()
    stalling.clear()
    leaving.clear()
    watchedSocket?.removeListener('data', onBytes)
    signal.removeEventListener('abort', stop)
    resources.inFlight.delete(inFlight)
    seat.release()
    settle(result, final)
    diagnostics.emit({ kind: 'exchange-stopped', level: 'info' })
    stopped.resolve()
    closed.resolve()
  }
}

function settle(
  result: Pick<ReturnType<typeof deferred<ExchangeResult>>, 'resolve' | 'reject'>,
  final: Exclude<Phase, Readonly<{ kind: 'closed' }>>,
): void {
  switch (final.kind) {
    case 'responding':
    case 'let-go':
      return
    case 'concluding':
      return result.resolve(final.outcome)
    case 'stopping':
      return result.resolve({ kind: 'stopped', responded: final.responded })
    case 'defective':
      return result.reject(final.error)
    case 'requesting':
    case 'reading-error':
      return result.reject(new Error(`exchange closed while ${final.kind}`))
    default: {
      const _exhaustive: never = final
      return _exhaustive
    }
  }
}

function resettable(
  ms: number | undefined,
  run: () => void,
): Readonly<{ set(): void; clear(): void }> {
  let timer: NodeJS.Timeout | undefined
  return {
    set() {
      clearTimeout(timer)
      if (ms !== undefined) timer = setTimeout(run, ms)
    },
    clear: () => clearTimeout(timer),
  }
}

function dropRest(stream: IncomingMessage, cut: () => void): void {
  let bytes = 0
  stream.on('data', (chunk: Uint8Array) => {
    bytes += chunk.byteLength
    if (bytes > LEFT_BYTES && !stream.complete) cut()
  })
}

type BodyOwner = Readonly<{
  localEnd(): LocalEnd | undefined
  letGo(): void
  leftEarly(stream: IncomingMessage): void
}>

function createBody(res: IncomingMessage, owner: BodyOwner): ResponseBody {
  let unclaimed: IncomingMessage | undefined = res
  return {
    claim() {
      if (unclaimed === undefined) return undefined
      const stream = unclaimed
      unclaimed = undefined
      return closeSourceOnEarlyEnd(readBytes(stream, owner), () => stream.destroy())
    },
    letGo: () => owner.letGo(),
  }
}

async function* readBytes(
  stream: IncomingMessage,
  owner: BodyOwner,
): AsyncGenerator<Uint8Array, void, undefined> {
  const source: AsyncIterator<unknown> = stream.iterator({ destroyOnReturn: false })
  try {
    for (;;) {
      const step = await nextChunk(source, () => owner.localEnd())
      if (step.done === true) return
      if (!(step.value instanceof Uint8Array)) throw new Error('response body chunk is not bytes')
      yield step.value
    }
  } finally {
    await source.return?.().catch((error: unknown) => {
      stream.destroy()
      throw error
    })
    if (!stream.destroyed && !stream.readableEnded) owner.leftEarly(stream)
  }
}

async function nextChunk(
  source: AsyncIterator<unknown>,
  localEnd: () => LocalEnd | undefined,
): Promise<IteratorResult<unknown>> {
  try {
    return await source.next()
  } catch (error) {
    const end = localEnd()
    switch (end) {
      case 'stop':
        throw new ResponseBodyStoppedError()
      case 'stall':
        throw new ResponseBodyStalledError()
      case undefined:
        throw new ResponseBodyReadError(error)
      default: {
        const _exhaustive: never = end
        return _exhaustive
      }
    }
  }
}

async function readErrorBody(
  res: IncomingMessage,
  limit: number,
  closeConnection: () => void,
): Promise<ErrorBody> {
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for await (const chunk of res) {
      if (!(chunk instanceof Uint8Array)) throw new NonByteChunk()
      total += chunk.byteLength
      if (total > limit) {
        closeConnection()
        return { kind: 'too-large' }
      }
      chunks.push(chunk)
    }
  } catch (error) {
    if (error instanceof NonByteChunk) throw new Error('error body chunk is not bytes')
    return { kind: 'read-failed' }
  }
  return { kind: 'complete', bytes: concat(chunks, total) }
}

class NonByteChunk extends Error {}

function concat(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function copyHeaders(headers: IncomingHttpHeaders): ResponseHeaders {
  const entries: [string, string | readonly string[]][] = []
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue
    entries.push([name, typeof value === 'string' ? value : Object.freeze([...value])])
  }
  return Object.freeze(Object.fromEntries(entries))
}

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: Error) => void
} {
  let resolve: (value: T) => void = noop
  let reject: (reason: Error) => void = noop
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

function noop(): void {}
