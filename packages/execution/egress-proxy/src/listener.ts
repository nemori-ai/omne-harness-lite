import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import type { Door } from './door.ts'
import { createHttpReader } from './http.ts'
import { serveSocks } from './socks.ts'

/** How long a client may take to say where it wants to go. */
const ASK_MS = 15_000
const SOCKS = 5

const doors = new WeakMap<Socket, Door>()
const timers = new WeakMap<Socket, NodeJS.Timeout>()
const known = (client: Socket) => clearTimeout(timers.get(client))
const readHttp = createHttpReader(client => doors.get(client), known)

export type Listening = Readonly<{ port: number; close(): void }>

const listenAt = (server: Server, port: number) =>
  new Promise<boolean>(settle => {
    const failed = () => settle(false)
    server.once('error', failed)
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      server.off('error', failed)
      settle(true)
    })
  })

/** Undefined: somebody else has all of these ports. Whoever comes in here is the sandbox of this door. */
export async function listenFor(
  door: Door,
  ports: Iterable<number>,
  connections: number,
): Promise<Listening | undefined> {
  const clients = new Set<Socket>()
  const server = createServer({ allowHalfOpen: true, noDelay: true }, client => {
    clients.add(client)
    doors.set(client, door)
    timers.set(
      client,
      setTimeout(() => client.destroy(), ASK_MS),
    )
    client.on('error', () => client.destroy())
    client.once('close', () => {
      known(client)
      clients.delete(client)
    })
    client.once('readable', () => {
      const first = client.read(1) as Buffer | null
      if (first === null) return void client.destroy()
      client.unshift(first)
      if (first[0] === SOCKS) serveSocks(client, door, () => known(client))
      else readHttp(client)
    })
  })
  // Room beside those that ask, so that one too many is told so.
  server.maxConnections = connections * 2
  for (const port of ports)
    if (await listenAt(server, port))
      return {
        port: (server.address() as AddressInfo).port,
        close() {
          server.close()
          for (const client of clients) client.destroy()
        },
      }
  return undefined
}
