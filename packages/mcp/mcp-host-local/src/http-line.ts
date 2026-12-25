import { EventSourceParserStream, type EventSourceMessage } from 'eventsource-parser/stream'
import { withParameter } from '@omne-harness/credential-place'
import { bodyOf } from './body.ts'
import { concealing } from './conceal.ts'
import { BYTE_LIMIT } from './limits.ts'
import type {
  AnswerHeaders,
  Exchange,
  FirstEvent,
  GetOpened,
  Line,
  LineEvent,
  Outbound,
} from './line.ts'
import { AsyncQueue } from './queue.ts'
import { SseEventBytes } from './sse-bytes.ts'

type Fetch = typeof fetch

const UNSENT_CODES: readonly string[] = [
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EADDRNOTAVAIL',
  'UND_ERR_CONNECT_TIMEOUT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
]

function codeOf(error: unknown): string | undefined {
  const cause: unknown = error instanceof Error ? error.cause : undefined
  if (typeof cause !== 'object' || cause === null || !('code' in cause)) return undefined
  return typeof cause.code === 'string' ? cause.code : undefined
}

function failedExchange(error: unknown): Exchange {
  const code = codeOf(error)
  const unsent = code !== undefined && (UNSENT_CODES.includes(code) || code.startsWith('ERR_SSL_'))
  return { kind: unsent ? 'unsent' : 'aborted' }
}

function headersOf(response: Response): AnswerHeaders {
  const headers: { [name: string]: string } = {}
  response.headers.forEach((value, name) => {
    headers[name.toLowerCase()] = value
  })
  return headers
}

function mediaTypeOf(response: Response): string {
  return (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
}

function eventsOf(body: ReadableStream<Uint8Array>): ReadableStream<EventSourceMessage> {
  return body
    .pipeThrough(new SseEventBytes(BYTE_LIMIT))
    .pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream())
}

async function* messagesOf(response: Response): AsyncGenerator<string> {
  const type = mediaTypeOf(response)
  if (type === 'application/json') {
    yield await bodyOf(response)
    return
  }
  if (type !== 'text/event-stream' || response.body === null) {
    await bodyOf(response).catch(() => undefined)
    return
  }
  for await (const event of eventsOf(response.body))
    if (event.event === undefined || event.event === 'message') yield event.data
}

const addressOf = (address: string, { parameters }: Pick<Outbound, 'parameters'>): string =>
  [...parameters].reduce((at, [name, value]) => withParameter(at, name, value), address)

type Linked = Readonly<{ controller: AbortController; unlink: () => void }>

export class HttpLine implements Line {
  readonly events: AsyncIterable<LineEvent>
  readonly openGet: (request: Omit<Outbound, 'text'>, signal: AbortSignal) => Promise<GetOpened>
  private readonly queue = new AsyncQueue<LineEvent>()
  private readonly target: string
  private readonly fetch: Fetch
  private readonly controllers = new Set<AbortController>()
  private endpoint: string | undefined
  private closed = false

  constructor(target: string, fetchFn: Fetch) {
    this.target = target
    this.fetch = fetchFn
    this.events = this.queue
    this.openGet = (request, signal) => this.getStream(request, signal)
  }

  private link(signal: AbortSignal): Linked {
    const controller = new AbortController()
    this.controllers.add(controller)
    const onAbort = () => controller.abort(signal.reason)
    if (signal.aborted) controller.abort(signal.reason)
    else signal.addEventListener('abort', onAbort)
    return {
      controller,
      unlink: () => {
        signal.removeEventListener('abort', onAbort)
        this.controllers.delete(controller)
      },
    }
  }

  async send(outbound: Outbound, signal: AbortSignal): Promise<Exchange> {
    if (this.closed) return { kind: 'unsent' }
    const linked = this.link(signal)
    const headers = new Headers(outbound.headers)
    headers.set('content-type', 'application/json')
    headers.set('accept', 'application/json, text/event-stream')
    let response: Response
    try {
      response = await this.fetch(addressOf(this.endpoint ?? this.target, outbound), {
        method: 'POST',
        headers,
        body: outbound.text,
        signal: linked.controller.signal,
        redirect: 'manual',
      })
    } catch (error) {
      linked.unlink()
      return linked.controller.signal.aborted ? { kind: 'aborted' } : failedExchange(error)
    }
    const answered = headersOf(response)
    const conceal = concealing(outbound.secrets)
    if (!response.ok) {
      const body = await bodyOf(response).catch(() => '')
      linked.unlink()
      return { kind: 'status', status: response.status, headers: answered, body: conceal(body) }
    }
    return {
      kind: 'stream',
      headers: answered,
      messages: this.stream(response, linked, conceal),
      abort: () => linked.controller.abort(),
    }
  }

  private stream(
    response: Response,
    linked: Linked,
    conceal: (text: string) => string,
  ): AsyncIterable<string> {
    const messages = messagesOf(response)
    return {
      [Symbol.asyncIterator]: () => {
        const iterator = messages[Symbol.asyncIterator]()
        return {
          next: () =>
            iterator.next().then(
              result => {
                if (!result.done) return { done: false, value: conceal(result.value) }
                linked.unlink()
                return result
              },
              error => {
                linked.unlink()
                throw error
              },
            ),
          return: () => {
            linked.unlink()
            linked.controller.abort()
            return iterator.return(undefined)
          },
        }
      },
    }
  }

  private async getStream(
    request: Omit<Outbound, 'text'>,
    signal: AbortSignal,
  ): Promise<GetOpened> {
    if (this.closed || this.endpoint !== undefined) return { kind: 'unavailable' }
    const linked = this.link(signal)
    const sent = new Headers(request.headers)
    sent.set('accept', 'text/event-stream')
    let response: Response
    try {
      response = await this.fetch(addressOf(this.target, request), {
        method: 'GET',
        headers: sent,
        signal: linked.controller.signal,
        redirect: 'manual',
      })
    } catch (error) {
      linked.unlink()
      return failedExchange(error).kind === 'unsent' ? { kind: 'unsent' } : { kind: 'unavailable' }
    }
    const conceal = concealing(request.secrets)
    if (response.status < 200 || response.status >= 300) {
      const body = await bodyOf(response).catch(() => '')
      linked.unlink()
      return {
        kind: 'status',
        status: response.status,
        headers: headersOf(response),
        body: conceal(body),
      }
    }
    return this.openStream(response, linked, conceal)
  }

  private async openStream(
    response: Response,
    linked: Linked,
    conceal: (text: string) => string,
  ): Promise<GetOpened> {
    const answered = headersOf(response)
    const reader =
      mediaTypeOf(response) === 'text/event-stream' && response.body !== null
        ? eventsOf(response.body).getReader()
        : undefined
    const first = reader === undefined ? undefined : await firstEventOf(reader)
    return {
      kind: 'stream',
      status: response.status,
      headers: answered,
      first,
      enter: endpoint => {
        this.endpoint = endpoint
        if (reader === undefined) linked.unlink()
        else void this.readSharedStream(reader, linked, conceal)
      },
      discard: () => {
        linked.unlink()
        linked.controller.abort()
        if (reader !== undefined) void reader.cancel().catch(() => undefined)
        else void response.body?.cancel().catch(() => undefined)
      },
    }
  }

  private async readSharedStream(
    reader: ReadableStreamDefaultReader<EventSourceMessage>,
    linked: Linked,
    conceal: (text: string) => string,
  ): Promise<void> {
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) break
        if (next.value.event === undefined || next.value.event === 'message')
          this.queue.push({ kind: 'line', text: conceal(next.value.data) })
      }
    } catch {}
    linked.unlink()
    if (!this.closed) this.queue.push({ kind: 'broken' })
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    for (const controller of this.controllers) controller.abort()
    this.controllers.clear()
    this.queue.end()
  }
}

async function firstEventOf(
  reader: ReadableStreamDefaultReader<EventSourceMessage>,
): Promise<FirstEvent | undefined> {
  const result = await reader.read().then(
    read => (read.done ? undefined : read.value),
    () => undefined,
  )
  if (result === undefined) return undefined
  return result.event === undefined
    ? { data: result.data }
    : { event: result.event, data: result.data }
}
