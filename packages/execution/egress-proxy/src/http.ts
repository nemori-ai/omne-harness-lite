import {
  createServer,
  request as send,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import type { Socket } from 'node:net'
import {
  destinationAt,
  destinationOf,
  type Destination,
} from '@omne-harness/execution-environment-contract'
import type { Told } from './book.ts'
import type { Door, Way } from './door.ts'
import { join, keepListening } from './joined.ts'

/** What belongs to one leg of the way alone. */
const HOP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]
const passedOn = (headers: IncomingHttpHeaders): IncomingHttpHeaders => {
  const named = String(headers.connection ?? '')
    .split(',')
    .map(each => each.trim().toLowerCase())
  const dropped = new Set([...HOP, ...named])
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !dropped.has(name)))
}

const REASON_LENGTH = 300
/** Half of the clients show the status line and nothing else. */
const phrase = (text: string) =>
  text
    .replace(/[^\x20-\x7E]+/gu, ' ')
    .trim()
    .slice(0, REASON_LENGTH)

type Answer = Readonly<{ status: 400 | 403 | 502; reason: string; body: string }>
const answerOf = (
  to: Destination,
  way: Readonly<{ kind: 'refused' | 'failed' } & Told>,
): Answer => {
  const isRefused = way.kind === 'refused'
  const reason = `sandbox: ${to.key} ${isRefused ? 'blocked: ' : 'not reached: '}${way.why}`
  return {
    status: isRefused ? 403 : 502,
    reason,
    body: `${reason}\n${way.next === undefined ? '' : `${way.next}\n`}`,
  }
}
const MISREAD: Answer = {
  status: 400,
  reason: 'sandbox: this port serves proxy requests alone',
  body: 'sandbox: this port serves proxy requests alone\n',
}
const PLAIN = 'text/plain; charset=utf-8'

/** Reads both kinds of proxy request; `doorOf` tells which door a connection came in by, `known` that it asked. */
export function createHttpReader(
  doorOf: (client: Socket) => Door | undefined,
  known: (client: Socket) => void,
) {
  const reader = createServer({ requireHostHeader: false })
  reader.on('clientError', (_error, client) => {
    if (client.writable) client.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
    else client.destroy()
  })
  reader.on('connect', (asked: IncomingMessage, stream, head: Buffer) => {
    void tunnel(asked, stream as Socket, head)
  })
  reader.on('request', (asked, answer) => void forward(asked, answer))

  async function tunnel(asked: IncomingMessage, client: Socket, head: Buffer) {
    known(client)
    client.on('error', () => client.destroy())
    // Answered in the version it asked in: the nc of macOS speaks 1.0 and takes nothing else.
    const version = `HTTP/${asked.httpVersion}`
    const refuse = ({ status, reason, body }: Answer) =>
      client.end(
        `${version} ${status} ${phrase(reason)}\r\nContent-Type: ${PLAIN}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
      )
    const to = destinationOf(asked.url ?? '')
    const door = doorOf(client)
    if (to === undefined || door === undefined) return void refuse(MISREAD)
    const stopListening = keepListening(client)
    const way = await door.way(client, to)
    const early = stopListening()
    if (way.kind === 'gone') return void client.destroy()
    if (way.kind !== 'through') return void refuse(answerOf(to, way))
    client.write(`${version} 200 Connection Established\r\n\r\n`)
    join(client, way.up, Buffer.concat([head, early]))
  }

  async function forward(asked: IncomingMessage, answer: ServerResponse) {
    const client = asked.socket
    known(client)
    const refuse = ({ status, reason, body }: Answer) => {
      if (answer.headersSent) return void answer.destroy()
      answer.writeHead(status, phrase(reason), { 'content-type': PLAIN, connection: 'close' })
      answer.end(body)
    }
    const url = URL.parse(asked.url ?? '')
    const door = doorOf(client)
    const isPlain = url !== null && url.protocol === 'http:' && url.username === ''
    const to = isPlain ? destinationAt(url.hostname, Number(url.port || 80)) : undefined
    if (url === null || to === undefined || door === undefined) return refuse(MISREAD)
    const way: Way = await door.way(client, to)
    if (way.kind === 'gone') return void client.destroy()
    if (way.kind !== 'through') return refuse(answerOf(to, way))
    const isChunked = asked.headers['transfer-encoding'] !== undefined
    const onward = send(
      {
        createConnection: () => way.up,
        method: asked.method,
        path: url.pathname + url.search,
        headers: {
          ...passedOn(asked.headers),
          host: url.host,
          connection: 'close',
          ...(isChunked ? { 'transfer-encoding': 'chunked' } : {}),
        },
      },
      got => {
        answer.writeHead(got.statusCode ?? 502, got.statusMessage, passedOn(got.headers))
        got.pipe(answer)
      },
    )
    // It may come paused, with what a proxy above sent behind its head.
    onward.on('socket', up => up.resume())
    onward.on('error', () => refuse(answerOf(to, { kind: 'failed', why: 'it broke off' })))
    answer.on('close', () => onward.destroy())
    asked.pipe(onward)
  }

  return (client: Socket) => void reader.emit('connection', client)
}
