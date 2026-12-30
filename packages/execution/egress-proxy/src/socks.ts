import type { Socket } from 'node:net'
import { destinationAt, type Destination } from '@omne-harness/execution-environment-contract'
import type { Door } from './door.ts'
import { join, keepListening } from './joined.ts'

const VERSION = 5
const CONNECT = 1
const REPLY = { granted: 0, notAllowed: 2, unreachable: 4, noCommand: 7, noAddress: 8 } as const
const NO_SIGN_IN = 0
const NONE_FITS = 0xff

const reply = (code: number) => Buffer.from([VERSION, code, 0, 1, 0, 0, 0, 0, 0, 0])

/** Undefined: more is to come. */
type Read<T> = Readonly<{ value: T; rest: Buffer }> | undefined

function greeting(bytes: Buffer): Read<boolean> {
  const count = bytes[1]
  if (count === undefined || bytes.length < 2 + count) return undefined
  return {
    value: bytes.subarray(2, 2 + count).includes(NO_SIGN_IN),
    rest: bytes.subarray(2 + count),
  }
}

/** The length of the address by its type; -1: no such type. */
const sizeOf = (type: number, first: number) =>
  type === 1 ? 4 : type === 4 ? 16 : type === 3 ? 1 + first : -1

const hostOf = (type: number, raw: Buffer): string =>
  type === 1
    ? raw.join('.')
    : type === 4
      ? (raw.toString('hex').match(/.{4}/gu) ?? []).join(':')
      : raw.subarray(1).toString('latin1')

function request(bytes: Buffer): Read<Destination | number> {
  const [version, command, , type, first] = bytes
  if (type === undefined || first === undefined) return undefined
  const size = sizeOf(type, first)
  if (version !== VERSION || command !== CONNECT) return { value: REPLY.noCommand, rest: bytes }
  if (size < 0) return { value: REPLY.noAddress, rest: bytes }
  const end = 4 + size
  if (bytes.length < end + 2) return undefined
  const to = destinationAt(hostOf(type, bytes.subarray(4, end)), bytes.readUInt16BE(end))
  return { value: to ?? REPLY.notAllowed, rest: bytes.subarray(end + 2) }
}

export function serveSocks(client: Socket, door: Door, known: () => void): void {
  let bytes: Buffer = Buffer.alloc(0)
  let isGreeted = false
  const read = (data: Buffer) => {
    bytes = Buffer.concat([bytes, data])
    if (!isGreeted) {
      const hello = greeting(bytes)
      if (hello === undefined) return
      if (!hello.value) return void client.end(Buffer.from([VERSION, NONE_FITS]))
      client.write(Buffer.from([VERSION, NO_SIGN_IN]))
      isGreeted = true
      bytes = hello.rest
    }
    const asked = request(bytes)
    if (asked === undefined) return
    client.off('data', read)
    client.pause()
    known()
    if (typeof asked.value === 'number') client.end(reply(asked.value))
    else void go(asked.value, asked.rest)
  }
  async function go(to: Destination, first: Buffer) {
    const stopListening = keepListening(client)
    const way = await door.way(client, to)
    const early = stopListening()
    if (way.kind === 'gone') client.destroy()
    else if (way.kind !== 'through')
      client.end(reply(way.kind === 'refused' ? REPLY.notAllowed : REPLY.unreachable))
    else {
      client.write(reply(REPLY.granted))
      join(client, way.up, Buffer.concat([first, early]))
    }
  }
  client.on('data', read)
  client.resume()
}
