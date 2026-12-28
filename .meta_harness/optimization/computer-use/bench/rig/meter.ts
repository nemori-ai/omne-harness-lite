// The way of every model request of a run. It holds the key: a guest is given a name of its run in its place, which is good
// for nothing else and for no longer than the run. It writes one line for each request and stops at the limit.
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { costIn, Purse, usageIn, type Spent } from '../src/purse.ts'

const PATHS = /^\/api\/(?:v1|alpha)\/[a-z/]+$/u
const NOT_PASSED = new Set([
  'host',
  'connection',
  'content-length',
  'authorization',
  'x-api-key',
  'accept-encoding',
])

export type MeterOptions = Readonly<{
  /** Absent: whatever asks is refused, as where nothing may be spent. */
  key?: string
  limit: number
  /** What one run may cost at the most; without it only the limit of all holds. */
  each?: number
  /** The most one request may cost, set aside while it is under way. */
  most: number
  ledger: string
  host: string
  origin?: string
}>
export type Meter = Readonly<{
  url: string
  spent(): number
  opens(run: string): string
  closes(run: string): void
  /** Whether the last answer a run had was the provider being out of reach or too busy. */
  wasRefused(run: string): boolean
  ends(): Promise<void>
}>

const linesOf = (file: string): readonly Spent[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line) as Spent)
    : []

/** A chat request is told its cost only where it asks for it. */
export function asking(path: string, body: string): string {
  if (!path.endsWith('/chat/completions')) return body
  const given = JSON.parse(body) as Record<string, unknown>
  return JSON.stringify({ ...given, usage: { include: true } })
}

export async function startMeter(options: MeterOptions): Promise<Meter> {
  const { key, ledger, most, origin = 'https://openrouter.ai' } = options
  const purse = new Purse(options.limit, linesOf(ledger), options.each)
  const runs = new Map<string, string>()
  const refused = new Map<string, boolean>()

  async function passes(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const says = (status: number, message: string): void => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { code: status, message } }))
    }
    const token =
      /^Bearer (.+)$/u.exec(request.headers.authorization ?? '')?.[1] ??
      request.headers['x-api-key']
    const run = typeof token === 'string' ? runs.get(token) : undefined
    if (run === undefined) return says(401, 'this is the key of no run under way')
    const path = new URL(request.url ?? '/', 'http://meter').pathname
    const wanted = path.startsWith('/api/') ? path : `/api${path}`
    if (!PATHS.test(wanted)) return says(404, 'nothing is passed on from here')
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    if (key === undefined) return says(403, 'no model may be asked in this run')
    const headers = Object.fromEntries(
      Object.entries(request.headers).filter(
        (entry): entry is [string, string] =>
          typeof entry[1] === 'string' && !NOT_PASSED.has(entry[0]),
      ),
    )
    headers['authorization'] = `Bearer ${key}`
    if (request.method === 'GET') {
      const answer = await fetch(`${origin}${wanted}`, { headers })
      response.writeHead(answer.status, {
        'content-type': answer.headers.get('content-type') ?? 'application/json',
      })
      return void response.end(Buffer.from(await answer.arrayBuffer()))
    }
    const sent = Buffer.concat(chunks)
    const isPacked = request.headers['content-encoding'] !== undefined
    const body = isPacked ? sent : asking(wanted, sent.toString('utf8'))
    const ticket = purse.take(run, most)
    if (ticket === null) return says(402, 'the money of these runs is spent')
    const from = performance.now()
    let said = ''
    let status = 0
    let id: string | null = null
    try {
      const answer = await fetch(`${origin}${wanted}`, { method: 'POST', headers, body })
      status = answer.status
      id = answer.headers.get('x-generation-id')
      response.writeHead(status, {
        'content-type': answer.headers.get('content-type') ?? 'application/json',
      })
      const words = new TextDecoder()
      if (answer.body !== null)
        for await (const chunk of answer.body) {
          said += words.decode(chunk, { stream: true })
          response.write(chunk)
        }
      response.end()
    } catch {
      if (response.headersSent) response.destroy()
      else says(502, 'the provider was not reached')
    } finally {
      // What the provider refused cost nothing; what broke off may have cost all it could.
      const spent = purse.settle(ticket, costIn(said) ?? (status >= 400 ? 0 : null))
      const { cost: _cost, ...usage } = usageIn(said) ?? {}
      const line = {
        ...spent,
        id,
        path: wanted,
        status,
        ms: Math.round(performance.now() - from),
        usage,
      }
      refused.set(run, status === 0 || status === 429 || status >= 500)
      appendFileSync(ledger, `${JSON.stringify(line)}\n`)
    }
  }

  const server = createServer((request, response) => {
    passes(request, response).catch(() => response.destroy())
  })
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, options.host, done)
  })
  const { port } = server.address() as AddressInfo
  return {
    url: `http://${options.host}:${String(port)}`,
    spent: () => purse.counted,
    opens(run) {
      const token = `run-${randomBytes(18).toString('base64url')}`
      runs.set(token, run)
      return token
    },
    closes(run) {
      for (const [token, whose] of runs) if (whose === run) runs.delete(token)
    },
    wasRefused: run => refused.get(run) ?? false,
    ends: () =>
      new Promise(done => {
        server.close(() => done())
        server.closeAllConnections()
      }),
  }
}
