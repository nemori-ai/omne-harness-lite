import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import type { IncomingHttpHeaders, ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import { askedIn, type Asked } from './asked.ts'
import { upgradeLive, type LiveScript } from './live-socket.ts'
import { interfacePath, pinnedUpstream, renderReply } from './wire.ts'

export const GATEWAY_PATH = '/api/v1/chat/completions'
export const GATEWAY_REFUSAL = JSON.stringify({
  error: { message: 'local test gateway: every request is refused', code: 400 },
})

export type GatewayAnswer = Readonly<{
  status: number
  contentType: string
  body: string
  headers?: Readonly<Record<string, string>>
  rest?: Readonly<{ after: Promise<void>; body: string }>
  /** After the body the stream ends in the middle of one more event. */
  breaksOff?: true
}>

// A script answers in chat-completions terms whatever interface the request was sent on, and reads `asked`, not `rawBody`.
export type GatewayScript = (
  request: Readonly<{
    index: number
    method: string
    origin: string
    asked: Asked
    posted: Readonly<Record<string, unknown>> | null
    rawBody: string
    path: string
    spoken: string
    answeredMs?: number
  }>,
) => GatewayAnswer | Promise<GatewayAnswer>
/** Where a request goes instead of to the script, as it came: null when the script answers it. */
export type GatewayRoute = (request: Parameters<GatewayScript>[0]) => string | null

const NOT_PASSED = new Set(['host', 'content-length', 'connection', 'accept-encoding'])

async function passOn(
  to: string,
  headers: IncomingHttpHeaders,
  body: string,
  response: ServerResponse,
): Promise<void> {
  const kept = Object.entries(headers).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && !NOT_PASSED.has(entry[0]),
  )
  const answered = await fetch(to, { method: 'POST', headers: kept, body })
  const contentType = answered.headers.get('content-type') ?? 'application/json'
  response.writeHead(answered.status, { 'content-type': contentType })
  if (answered.body !== null) for await (const chunk of answered.body) response.write(chunk)
  response.end()
}

const now = (): number =>
  /* wall-clock: operation-timing -- what the gateway itself spends answering a request, for the readings of the lab */ performance.now()

const refusal: GatewayScript = () => ({
  status: 400,
  contentType: 'application/json',
  body: GATEWAY_REFUSAL,
})

export type ModelGateway = Readonly<{
  url: string
  certPath: string
  requests(): number
  authorizations(): readonly (string | null)[]
  trustInProcess(): void
  close(): Promise<void>
}>

/** A certificate for 127.0.0.1; two trusted servers of one process need two names, the issuer is found by it. */
export function certificate(
  directory: string,
  name = '127.0.0.1',
): { keyPath: string; certPath: string } {
  const keyPath = join(directory, 'key.pem')
  const certPath = join(directory, 'cert.pem')
  const { BASELINE: _inherited, ...env } = process.env
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-subj',
      `/CN=${name}`,
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { env, stdio: 'ignore' },
  )
  return { keyPath, certPath }
}

export async function startModelGateway(
  answer: GatewayScript = refusal,
  route: GatewayRoute = () => null,
  live?: LiveScript,
): Promise<ModelGateway> {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'harness-model-gateway-')))
  const { keyPath, certPath } = certificate(directory)
  const cert = readFileSync(certPath, 'utf8')
  let count = 0
  let answeredMs = 0
  const authorizations: (string | null)[] = []
  const server = createServer({ key: readFileSync(keyPath), cert }, (request, response) => {
    const index = count
    count += 1
    authorizations.push(request.headers.authorization ?? null)
    const path = new URL(request.url ?? '/', 'https://127.0.0.1').pathname
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const began = now()
      void Promise.resolve()
        .then(async () => {
          const rawBody = Buffer.concat(chunks).toString('utf8')
          const spoken = interfacePath(path, rawBody)
          const received = {
            index,
            method: request.method ?? 'GET',
            origin: `https://${request.headers.host ?? '127.0.0.1'}`,
            ...askedIn(path, rawBody),
            rawBody,
            path,
            spoken,
            answeredMs,
          }
          const to = route(received)
          if (to === null)
            return renderReply(spoken, await answer(received), pinnedUpstream(rawBody))
          await passOn(to, request.headers, rawBody, response)
          return null
        })
        .then(reply => {
          if (reply === null) return
          response.writeHead(reply.status, {
            'content-type': reply.contentType,
            ...reply.headers,
          })
          if (reply.rest === undefined) {
            response.end(reply.breaksOff === true ? `${reply.body}data: {"ty` : reply.body)
            answeredMs += now() - began
            return
          }
          const rest = reply.rest
          response.write(reply.body)
          answeredMs += now() - began
          void rest.after.then(
            () => response.end(rest.body),
            () => response.end(rest.body),
          )
        })
        .catch(() => {
          if (!response.headersSent) response.writeHead(502, { 'content-type': 'application/json' })
          response.end(JSON.stringify({ error: { message: 'test gateway script failed' } }))
        })
    })
  })
  // A live session is a WebSocket upgrade; without a live script the gateway takes none.
  server.on('upgrade', (request, socket) => {
    if (live === undefined) socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n')
    else upgradeLive(request, socket, live)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  let trusted = false
  return {
    url: `https://127.0.0.1:${String(port)}${GATEWAY_PATH}`,
    certPath,
    requests: () => count,
    authorizations: () => [...authorizations],
    // Each gateway adds and takes back its own certificate only: another gateway of the process may trust its own.
    trustInProcess: () => {
      if (trusted) return
      trusted = true
      setDefaultCACertificates([...getCACertificates('default'), cert])
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      if (trusted)
        setDefaultCACertificates(getCACertificates('default').filter(each => each !== cert))
      trusted = false
      rmSync(directory, { recursive: true, force: true })
    },
  }
}
