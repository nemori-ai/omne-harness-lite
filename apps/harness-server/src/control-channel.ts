import { createConnection, createServer } from 'node:net'

type Line = Readonly<Record<string, unknown>>
const REQUEST_LIMIT = 64 * 1024

/** Answers one request: `tell` writes one line of the reply; the reply ends when this settles. */
export type ChannelHandler = (request: unknown, tell: (line: Line) => void) => Promise<void>

/** One request-reply channel: a socket on Unix, a named pipe on Windows. */
export type Channel = Readonly<{ path: string; close(): Promise<void> }>

/** Listens where a request is one JSON line and the reply is JSON lines, until the handler settles. */
export async function listenChannel(path: string, handle: ChannelHandler): Promise<Channel> {
  const server = createServer(socket => {
    let received = ''
    let answered = false
    const tell = (line: Line): void => void socket.write(`${JSON.stringify(line)}\n`)
    socket.setEncoding('utf8')
    socket.on('error', () => undefined)
    socket.on('data', (chunk: string) => {
      if (answered) return
      received += chunk
      const end = received.indexOf('\n')
      if (end === -1 && received.length <= REQUEST_LIMIT) return
      answered = true
      const request = end === -1 ? undefined : requestOf(received.slice(0, end))
      void handle(request, tell)
        .catch(() => tell({ kind: 'result', outcome: 'refused', reason: 'internal' }))
        .finally(() => socket.end())
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, resolve)
  })
  return {
    path,
    // Closing the server takes the socket file away.
    close: () => new Promise<void>(resolve => void server.close(() => resolve())),
  }
}

/** Sends one request and gives every line of the reply. */
export function askChannel(path: string, request: Line): Promise<Line[]> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path)
    let received = ''
    socket.setEncoding('utf8')
    socket.once('error', reject)
    socket.once('connect', () => socket.write(`${JSON.stringify(request)}\n`))
    socket.on('data', (chunk: string) => (received += chunk))
    socket.once('end', () =>
      resolve(
        received
          .split('\n')
          .filter(line => line !== '')
          .map(line => JSON.parse(line) as Line),
      ),
    )
  })
}

function requestOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
