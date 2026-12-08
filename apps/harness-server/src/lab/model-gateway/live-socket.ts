import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

const ACCEPT_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const TEXT = 0x1
const CLOSE = 0x8
const PING = 0x9
const PONG = 0xa

export type LiveMessage = Readonly<Record<string, unknown>>

/** One live session a client opened on the gateway: what it said, in order, and the way to answer it. */
export type LiveLink = Readonly<{
  path: string
  heard: readonly LiveMessage[]
  send(message: LiveMessage): void
  close(): void
  /** Called with each message the client says, after it is kept in `heard`. */
  listen(listener: (message: LiveMessage) => void): void
}>

/** Answers the opening of a live session: `refuse` gives the client a 403 and no session. */
export type LiveScript = (link: LiveLink) => 'open' | 'refuse'

function frame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length
  const head =
    length < 126
      ? Buffer.from([0x80 | opcode, length])
      : length < 65_536
        ? Buffer.from([0x80 | opcode, 126, length >> 8, length & 0xff])
        : Buffer.concat([Buffer.from([0x80 | opcode, 127]), bigLength(length)])
  return Buffer.concat([head, payload])
}

function bigLength(length: number): Buffer {
  const bytes = Buffer.alloc(8)
  bytes.writeBigUInt64BE(BigInt(length))
  return bytes
}

type Frame = Readonly<{ opcode: number; payload: Buffer; size: number }>

// A client masks every frame it sends (RFC 6455 5.3); the clients here send each message in one frame.
function nextFrame(buffer: Buffer): Frame | null {
  if (buffer.length < 2) return null
  const opcode = buffer[0]! & 0x0f
  const masked = (buffer[1]! & 0x80) !== 0
  let length = buffer[1]! & 0x7f
  let at = 2
  if (length === 126) {
    if (buffer.length < 4) return null
    length = buffer.readUInt16BE(2)
    at = 4
  } else if (length === 127) {
    if (buffer.length < 10) return null
    length = Number(buffer.readBigUInt64BE(2))
    at = 10
  }
  const mask = masked ? buffer.subarray(at, at + 4) : null
  if (masked) at += 4
  if (buffer.length < at + length) return null
  const payload = Buffer.from(buffer.subarray(at, at + length))
  if (mask !== null)
    for (let index = 0; index < length; index += 1) payload[index]! ^= mask[index % 4]!
  return { opcode, payload, size: at + length }
}

/** Takes an upgrade of the gateway's server to a WebSocket and runs one live session on it as the script says. */
export function upgradeLive(request: IncomingMessage, socket: Duplex, script: LiveScript): void {
  const key = request.headers['sec-websocket-key']
  const heard: LiveMessage[] = []
  const listeners: ((message: LiveMessage) => void)[] = []
  let open = true
  const link: LiveLink = {
    path: new URL(request.url ?? '/', 'https://127.0.0.1').pathname,
    heard,
    send(message) {
      if (open) socket.write(frame(TEXT, Buffer.from(JSON.stringify(message), 'utf8')))
    },
    close() {
      if (!open) return
      open = false
      socket.end(frame(CLOSE, Buffer.from([0x03, 0xe8])))
    },
    listen(listener) {
      listeners.push(listener)
    },
  }
  if (typeof key !== 'string' || script(link) === 'refuse') {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    return
  }
  const accept = createHash('sha1').update(`${key}${ACCEPT_GUID}`).digest('base64')
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  )
  let buffer = Buffer.alloc(0)
  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk])
    for (let found = nextFrame(buffer); found !== null; found = nextFrame(buffer)) {
      buffer = buffer.subarray(found.size)
      if (found.opcode === PING) socket.write(frame(PONG, found.payload))
      if (found.opcode === CLOSE) link.close()
      if (found.opcode !== TEXT) continue
      let message: unknown
      try {
        message = JSON.parse(found.payload.toString('utf8'))
      } catch {
        continue
      }
      if (typeof message !== 'object' || message === null) continue
      heard.push(message as LiveMessage)
      for (const listener of listeners) listener(message as LiveMessage)
    }
  })
  socket.on('error', () => {
    open = false
  })
  socket.on('close', () => {
    open = false
  })
}
