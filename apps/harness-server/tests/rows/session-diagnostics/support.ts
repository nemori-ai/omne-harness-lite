import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { createServer } from 'node:https'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { askedIn, type Asked } from '../../../src/lab/model-gateway/asked.ts'
import {
  interfacePath,
  pinnedUpstream,
  renderReply,
  streamTranslator,
} from '../../fixtures/gateway-wire.ts'
import { bodyOf, type CliRun } from '../../r9/support.ts'

export const GATEWAY_PATH = '/api/v1/chat/completions'

export const UPSTREAM_504_BODY = JSON.stringify({
  error: { message: 'local test gateway: upstream timed out', code: 504 },
})

export type GatewayReply = Readonly<{
  kind: 'answer'
  status: number
  contentType: string
  body: string
  headers?: Readonly<Record<string, string>>
}>
/**
 * `partial` writes the head and the first frames of a streamed success, then one more frame every
 * `everyMs` while the connection lasts: an answer still being generated, never finished.
 */
export type ScenarioAnswer =
  | GatewayReply
  | Readonly<{ kind: 'hold' }>
  | Readonly<{ kind: 'partial'; body: string; more: string; everyMs: number }>
  /** The head and the first frames of a streamed success, then the connection is cut. */
  | Readonly<{ kind: 'break'; body: string; headers?: Readonly<Record<string, string>> }>
  /** The head and the first frames of a streamed success, then silence until `finishStalled`. */
  | Readonly<{ kind: 'stall'; body: string; rest: string }>

export const answer504: GatewayReply = Object.freeze({
  kind: 'answer',
  status: 504,
  contentType: 'application/json',
  body: UPSTREAM_504_BODY,
})

export type ScenarioScript = (
  request: Readonly<{ index: number; asked: Asked; method: string; path: string }>,
) => ScenarioAnswer

export type ScenarioGateway = Readonly<{
  url: string
  certPath: string
  received(): number
  held(): number
  release(answer: GatewayReply): void
  /** The next `count` connections are closed before their TLS handshake: each is a failed connect. */
  refuseConnections(count: number): void
  refused(): number
  stalled(): number
  /** Writes the rest of every stalled answer and ends it. */
  finishStalled(): void
  close(): Promise<void>
}>

function certificate(directory: string): { keyPath: string; certPath: string } {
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
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { env, stdio: 'ignore' },
  )
  return { keyPath, certPath }
}

export async function startScenarioGateway(script: ScenarioScript): Promise<ScenarioGateway> {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'harness-diagnostics-gateway-')))
  const { keyPath, certPath } = certificate(directory)
  let count = 0
  const held = new Map<ServerResponse, (reply: GatewayReply) => void>()
  const stalled = new Map<ServerResponse, string>()
  // A streamed success is written in the interface the request speaks; anything else goes out as is.
  const write = (
    response: ServerResponse,
    reply: GatewayReply,
    spoken: string,
    upstream: string | undefined,
  ): void => {
    const { body } = renderReply(spoken, reply, upstream)
    response.writeHead(reply.status, { 'content-type': reply.contentType, ...reply.headers })
    response.end(body)
  }
  const server = createServer(
    { key: readFileSync(keyPath), cert: readFileSync(certPath) },
    (request, response) => {
      const index = count
      count += 1
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        const { pathname } = new URL(request.url ?? '/', 'https://127.0.0.1')
        const spoken = interfacePath(pathname, body)
        const upstream = pinnedUpstream(body)
        const path = request.url ?? '/'
        const reply = script({
          index,
          asked: askedIn(pathname, body).asked,
          method: request.method ?? 'GET',
          path,
        })
        if (reply.kind === 'partial') {
          const translate = streamTranslator(spoken, upstream) ?? ((part: string) => part)
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.write(translate(reply.body))
          const timer = setInterval(() => response.write(translate(reply.more)), reply.everyMs)
          response.on('close', () => clearInterval(timer))
          return
        }
        if (reply.kind === 'break') {
          const translate = streamTranslator(spoken, upstream) ?? ((part: string) => part)
          response.writeHead(200, { 'content-type': 'text/event-stream', ...reply.headers })
          response.write(translate(reply.body))
          setTimeout(() => response.destroy(), 50)
          return
        }
        if (reply.kind === 'stall') {
          const translate = streamTranslator(spoken, upstream) ?? ((part: string) => part)
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.write(translate(reply.body))
          stalled.set(response, translate(reply.rest))
          response.on('close', () => stalled.delete(response))
          return
        }
        if (reply.kind === 'hold') {
          held.set(response, later => write(response, later, spoken, upstream))
          response.on('close', () => held.delete(response))
          return
        }
        write(response, reply, spoken, upstream)
      })
    },
  )
  let refusing = 0
  let refused = 0
  server.on('connection', (socket: Socket) => {
    if (refusing === 0) return
    refusing -= 1
    refused += 1
    socket.destroy()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  const release: ScenarioGateway['release'] = reply => {
    const pending = Array.from(held)
    held.clear()
    for (const [, answer] of pending) answer(reply)
  }
  return {
    url: `https://127.0.0.1:${String(port)}${GATEWAY_PATH}`,
    certPath,
    received: () => count,
    held: () => held.size,
    release,
    refuseConnections: count => {
      refusing = count
    },
    refused: () => refused,
    stalled: () => stalled.size,
    finishStalled: () => {
      for (const [response, rest] of stalled) response.end(rest)
      stalled.clear()
    },
    close: async () => {
      release(answer504)
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      rmSync(directory, { recursive: true, force: true })
    },
  }
}

export type Cli = (args: readonly string[], credential?: string) => Promise<CliRun>

export type DiagnosticsBody = Readonly<{
  runs: readonly Record<string, unknown>[]
  gaps: readonly Readonly<{ source: string; subject: string; reason: string }>[]
  complete: boolean
}>

export function diagnosticsBodyOf(read: CliRun): DiagnosticsBody | undefined {
  if (read.status !== 0) return undefined
  const body = bodyOf(read)
  if (!Array.isArray(body['runs']) || !Array.isArray(body['gaps'])) return undefined
  return body as DiagnosticsBody
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

export async function untilRunEnded(
  cli: Cli,
  session: string,
  timeoutMs: number,
): Promise<Readonly<{ run: Record<string, unknown>; body: DiagnosticsBody }>> {
  const deadline = Date.now() + timeoutMs
  let last: CliRun | undefined
  for (;;) {
    last = await cli(['read-session-diagnostics', '--session', session, '--json'])
    const body = diagnosticsBodyOf(last)
    const run = body?.runs[0]
    if (body !== undefined && run !== undefined && run['terminal'] !== null) return { run, body }
    if (Date.now() > deadline) break
    await sleep(500)
  }
  throw new Error(
    `the Run of session ${session} did not end within ${String(timeoutMs)} ms; last read: status ${String(last.status)}\nstdout:\n${last.stdout}\nstderr:\n${last.stderr}`,
  )
}

export function structuredCauseOf(run: Record<string, unknown>): unknown {
  const terminal = run['terminal'] as { cause?: { structured?: unknown } } | null
  return terminal?.cause?.structured
}

export function modelCallsOf(run: Record<string, unknown>): Record<string, unknown>[] {
  const calls = run['modelCalls']
  return Array.isArray(calls) ? (calls as Record<string, unknown>[]) : []
}

export async function until(ready: () => boolean, what: string, ms: number): Promise<void> {
  const deadline = Date.now() + ms
  while (!ready()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await sleep(50)
  }
}

export async function registerAndLogin(cli: Cli, who: string, credential: string): Promise<void> {
  for (const step of [
    await cli(['register', '--login-identifier', who], credential),
    await cli(['login', '--login-identifier', who], credential),
  ])
    expect(step.status, step.stderr).toBe(0)
}

export async function createSession(cli: Cli): Promise<string> {
  const created = await cli([
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
  ])
  expect(created.status, created.stderr).toBe(0)
  return String(bodyOf(created)['session'])
}

export async function sendInput(cli: Cli, session: string, text: string): Promise<void> {
  const sent = await cli(['send-input', '--session', session, '--text', text])
  expect(sent.status, sent.stderr).toBe(0)
}
