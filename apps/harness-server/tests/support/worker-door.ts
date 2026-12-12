import { createServer, request } from 'node:http'
import { freePort } from './listening.ts'

/** A loopback address that reaches one worker's own socket, so a client can ask that worker. */
export async function doorTo(socketPath: string): Promise<{ origin: string; close: () => void }> {
  const door = createServer((incoming, outgoing) => {
    const forwarded = request(
      {
        socketPath,
        path: incoming.url ?? '/',
        method: incoming.method ?? 'GET',
        headers: incoming.headers,
      },
      answer => {
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(outgoing)
      },
    )
    forwarded.once('error', () => outgoing.writeHead(502).end())
    incoming.pipe(forwarded)
  })
  const port = await freePort()
  await new Promise<void>(resolve => door.listen(port, '127.0.0.1', () => resolve()))
  return { origin: `http://127.0.0.1:${String(port)}`, close: () => door.close() }
}
