import http from 'node:http'
import net, { type AddressInfo, type Socket } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import type { DestinationKey, ReachAnswer } from '@omne-harness/execution-environment-contract'
import { createDoor, type DoorLimits, type DoorWorld } from '../src/door.ts'
import { listenFor } from '../src/listener.ts'
import type { ConnectionRecord } from '../src/record.ts'

export { sleep }
export const OPEN = { kind: 'open', because: 'told so' } as const satisfies ReachAnswer
export const shut = (why: string, next?: string): ReachAnswer => ({
  kind: 'shut',
  why,
  ...(next === undefined ? {} : { next }),
})

const listen = (server: net.Server) =>
  new Promise<number>(settle =>
    server.listen(0, '127.0.0.1', () => settle((server.address() as AddressInfo).port)),
  )

/** What stands for the outside: one server that repeats what it is told, one that answers HTTP. */
export async function openOutside() {
  const seen = { connections: 0, bytes: 0 }
  const echo = net.createServer({ allowHalfOpen: true }, socket => {
    seen.connections += 1
    socket.on('data', data => {
      seen.bytes += data.length
      socket.write(data)
    })
    socket.on('end', () => socket.end('BYE'))
    socket.on('error', () => undefined)
  })
  const web = http.createServer((asked, answer) => {
    let size = 0
    asked.on('data', (data: Buffer) => (size += data.length))
    asked.on('end', () =>
      answer.end(
        `web ${asked.method} ${asked.headers.host} ${asked.url} body=${size} signed=${asked.headers['proxy-authorization'] ?? 'no'}`,
      ),
    )
  })
  return {
    seen,
    echo: await listen(echo),
    web: await listen(web),
    close: () => void [echo, web].forEach(server => server.close()),
  }
}

type Options = Readonly<{
  answer?: (to: DestinationKey) => ReachAnswer | Promise<ReachAnswer>
  opened?: Parameters<typeof createDoor>[0]['opened']
  limits?: Partial<DoorLimits>
  world?: Partial<DoorWorld>
}>

/** A door in this process, whose names all lead to the outside above. */
export async function openDoor(options: Options = {}) {
  const asked: DestinationKey[] = []
  const records: ConnectionRecord[] = []
  const resolved: string[] = []
  let answer = options.answer ?? ((): ReachAnswer => OPEN)
  const limits = { holdMs: 1_000, connections: 256, ...options.limits }
  const door = createDoor({ holder: 'one', opened: options.opened ?? [] }, limits, {
    ask(holder, to) {
      asked.push(to)
      void Promise.resolve()
        .then(() => answer(to))
        .then(said => door.answered(holder, to, said))
    },
    letGo: () => undefined,
    write: async record => {
      records.push(record)
      return true
    },
    resolve: async host => {
      resolved.push(host)
      const address = { 'meta.test': '169.254.169.254', 'lan.test': '192.168.1.1' }[host]
      return [{ address: address ?? '127.0.0.1', family: 4 }]
    },
    reachOf: address =>
      address === '127.0.0.1' ? 'public' : address.startsWith('192.') ? 'private' : 'here',
    ...options.world,
  })
  const listening = await listenFor(door, [0], limits.connections)
  if (listening === undefined) throw new Error('no port')
  return {
    door,
    port: listening.port,
    asked,
    records,
    resolved,
    says: (next: NonNullable<Options['answer']>) => (answer = next),
    kinds: () => records.map(({ kind }) => kind),
    async close() {
      listening.close()
      await door.shut()
    },
  }
}

export type Tunnel = Readonly<{ client: Socket; status: string; isOpen: boolean; body(): string }>

export const tunnel = (port: number, target: string, version = '1.1'): Promise<Tunnel> =>
  new Promise(settle => {
    const client = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true })
    let text = ''
    let status: string | undefined
    const told = (line: string) => {
      if (status !== undefined) return
      status = line
      settle({ client, status, isOpen: / 200 /u.test(line), body: () => text })
    }
    client.on('error', () => told('broke off'))
    client.on('close', () => told('hung up'))
    client.on('data', data => {
      text += data.toString('latin1')
      const end = text.indexOf('\r\n\r\n')
      if (status !== undefined || end < 0) return
      const line = text.split('\r\n')[0]!
      text = text.slice(end + 4)
      told(line)
    })
    client.write(`CONNECT ${target} HTTP/${version}\r\nHost: ${target}\r\n\r\n`, 'latin1')
  })

/** Everything answered to these bytes until the other side hangs up. */
export const said = (port: number, bytes: string | Buffer): Promise<string> =>
  new Promise(settle => {
    const client = net.connect(port, '127.0.0.1')
    let text = ''
    client.on('data', data => (text += data.toString('utf8')))
    client.on('close', () => settle(text))
    client.on('error', () => settle(text))
    client.write(typeof bytes === 'string' ? Buffer.from(bytes, 'latin1') : bytes)
  })

export const socksTo = (host: string, port: number): Buffer => {
  const name = Buffer.from(host, 'latin1')
  return Buffer.concat([
    Buffer.from([5, 1, 0, 5, 1, 0, 3, name.length]),
    name,
    Buffer.from([port >> 8, port & 255]),
  ])
}
/** The code a SOCKS request is answered with, and what comes after. */
export const socks = (port: number, host: string, to: number, first = '') =>
  new Promise<Readonly<{ code: number; client: Socket; body(): string }>>(settle => {
    const client = net.connect(port, '127.0.0.1')
    let got = Buffer.alloc(0)
    client.on('error', () => undefined)
    client.on('data', data => {
      got = Buffer.concat([got, data])
      if (got.length < 12) return
      settle({ code: got[3]!, client, body: () => got.subarray(12).toString() })
    })
    client.write(socksTo(host, to))
    if (first !== '') client.write(first)
  })
