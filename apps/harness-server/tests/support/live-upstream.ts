import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import { certificate } from '../fixtures/model-gateway.ts'

const PATH = '/v1/live/sessions'
const ACCEPT_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
export const UPSTREAM_ANSWER = 'v=0 answer of the live upstream double'

/** A made session as the double saw it: the body it was made with and what came on its side channel. */
export type MadeSession = Readonly<{ id: string; body: unknown; heard: unknown[] }>

/** The upstream of direct live calls, in this process: it makes a session from an offer and answers
 * it, then speaks on the side channel the transport attaches; the test ends a session when it wants. */
export type LiveUpstreamDouble = Readonly<{
  /** The address of making a session; the side channel is under it. */
  url: string
  made(): readonly MadeSession[]
  /** Says on the side channel of the session that it closed, then closes the channel. */
  hangUp(id: string): void
  close(): Promise<void>
}>

function frame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8')
  const length = payload.length
  const head =
    length < 126
      ? Buffer.from([0x81, length])
      : length < 65_536
        ? Buffer.from([0x81, 126, length >> 8, length & 0xff])
        : Buffer.concat([Buffer.from([0x81, 127]), bigLength(length)])
  return Buffer.concat([head, payload])
}

function bigLength(length: number): Buffer {
  const bytes = Buffer.alloc(8)
  bytes.writeBigUInt64BE(BigInt(length))
  return bytes
}

/** The text frames of a client, unmasked, as they come; a close frame is answered and ends it. */
function readFrames(socket: Socket, text: (data: string) => void): void {
  let buffered = Buffer.alloc(0)
  socket.on('data', (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk])
    for (;;) {
      if (buffered.length < 2) return
      const opcode = (buffered[0] ?? 0) & 0x0f
      let length = (buffered[1] ?? 0) & 0x7f
      let at = 2
      if (length === 126) {
        if (buffered.length < 4) return
        length = buffered.readUInt16BE(2)
        at = 4
      } else if (length === 127) {
        if (buffered.length < 10) return
        length = Number(buffered.readBigUInt64BE(2))
        at = 10
      }
      if (buffered.length < at + 4 + length) return
      const mask = buffered.subarray(at, at + 4)
      const payload = Buffer.from(buffered.subarray(at + 4, at + 4 + length))
      for (let i = 0; i < payload.length; i += 1)
        payload[i] = (payload[i] ?? 0) ^ (mask[i % 4] ?? 0)
      buffered = buffered.subarray(at + 4 + length)
      if (opcode === 0x1) text(payload.toString('utf8'))
      if (opcode === 0x8) {
        socket.end(Buffer.from([0x88, 0]))
        return
      }
    }
  })
}

export async function startLiveUpstream(): Promise<LiveUpstreamDouble> {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'harness-live-upstream-')))
  const { keyPath, certPath } = certificate(directory, 'live upstream double')
  const cert = readFileSync(certPath, 'utf8')
  const sessions = new Map<string, { body: unknown; heard: unknown[]; socket?: Socket }>()
  let events = 0
  const say = (socket: Socket, event: Record<string, unknown>) => {
    events += 1
    socket.write(frame(JSON.stringify({ event_id: `ev_${String(events)}`, ...event })))
  }
  const server = createServer({ key: readFileSync(keyPath), cert }, (request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      if (request.method !== 'POST' || request.url !== PATH) {
        response.writeHead(404).end()
        return
      }
      const id = `live_double_${String(sessions.size + 1)}`
      sessions.set(id, { body: JSON.parse(Buffer.concat(chunks).toString('utf8')), heard: [] })
      response.writeHead(201, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ session: { id }, transport: { sdp: UPSTREAM_ANSWER } }))
    })
  })
  server.on('upgrade', (request, socket: Socket) => {
    const match = /^\/v1\/live\/sessions\/([^/]+)\/attach$/u.exec(request.url ?? '')
    const session = match === null ? undefined : sessions.get(decodeURIComponent(match[1] ?? ''))
    const key = request.headers['sec-websocket-key']
    if (session === undefined || typeof key !== 'string') {
      socket.end('HTTP/1.1 404 Not Found\r\n\r\n')
      return
    }
    const accept = createHash('sha1').update(`${key}${ACCEPT_GUID}`).digest('base64')
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    session.socket = socket
    readFrames(socket, data => session.heard.push(JSON.parse(data)))
    say(socket, { type: 'session.started', session: { id: match?.[1] } })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  setDefaultCACertificates([...getCACertificates('default'), cert])
  const { port } = server.address() as AddressInfo
  return {
    url: `https://127.0.0.1:${String(port)}${PATH}`,
    made: () => [...sessions].map(([id, { body, heard }]) => ({ id, body, heard: [...heard] })),
    hangUp(id) {
      const socket = sessions.get(id)?.socket
      if (socket === undefined) throw new Error(`no side channel of ${id}`)
      say(socket, { type: 'session.closed', reason: 'remote_hangup', usage: { seconds: 3 } })
      socket.end(Buffer.from([0x88, 0]))
    },
    close: async () => {
      server.closeAllConnections()
      for (const { socket } of sessions.values()) socket?.destroy()
      await new Promise<void>(resolve => server.close(() => resolve()))
      setDefaultCACertificates(getCACertificates('default').filter(each => each !== cert))
      rmSync(directory, { recursive: true, force: true })
    },
  }
}
