import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { createServer } from 'node:https'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCACertificates, setDefaultCACertificates } from 'node:tls'
import type { AddressInfo } from 'node:net'

export type ExaRequest = Readonly<{
  apiKey: string | undefined
  body: unknown
  method: string
  path: string
}>

export type ExaAnswer = Readonly<{
  status: number
  body: unknown
  contentType?: string
  location?: string
}>

export type ExaScript = (request: ExaRequest & { index: number }) => ExaAnswer | Promise<ExaAnswer>

export function exaResult(title: string, url: string, highlight: string) {
  return { title, url, publishedDate: '2026-11-01', highlights: [highlight] }
}

export const exaResults = (results: readonly unknown[]): ExaAnswer => ({
  status: 200,
  body: { results },
})

export type ExaStub = Readonly<{
  url: string
  certificateAuthority: string
  trustInProcess(): void
  requests(): readonly ExaRequest[]
  answer(script: ExaScript): void
  close(): Promise<void>
}>

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

export async function startExaStub(initial: ExaScript = () => exaResults([])): Promise<ExaStub> {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'omne-search-tls-')))
  const keyPath = join(directory, 'key.pem')
  const certPath = join(directory, 'cert.pem')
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
      '/CN=search-test-' + randomUUID(),
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  )
  const cert = readFileSync(certPath, 'utf8')
  let trusted = false
  const requests: ExaRequest[] = []
  let script = initial
  const server = createServer({ key: readFileSync(keyPath), cert }, (request, response) => {
    void (async () => {
      const text = await readBody(request)
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        body =
          request.headers['content-type'] === 'application/x-www-form-urlencoded'
            ? Object.fromEntries(new URLSearchParams(text))
            : text
      }
      const header = request.headers['x-api-key']
      const seen: ExaRequest = {
        method: request.method ?? '',
        path: request.url ?? '',
        apiKey: typeof header === 'string' ? header : undefined,
        body,
      }
      const index = requests.length
      requests.push(seen)
      let answer: ExaAnswer
      try {
        answer = await script({ ...seen, index })
      } catch {
        answer = { status: 500, body: { error: 'stub script threw' } }
      }
      response.writeHead(answer.status, {
        'content-type': answer.contentType ?? 'application/json',
        ...(answer.location ? { location: answer.location } : {}),
      })
      response.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body))
    })()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const { port } = server.address() as AddressInfo
  return {
    url: `https://127.0.0.1:${String(port)}/search`,
    certificateAuthority: cert,
    trustInProcess: () => {
      if (!trusted) {
        trusted = true
        setDefaultCACertificates([...getCACertificates('default'), cert])
      }
    },
    requests: () => requests,
    answer: next => {
      script = next
    },
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
      if (trusted)
        setDefaultCACertificates(getCACertificates('default').filter(each => each !== cert))
      rmSync(directory, { recursive: true, force: true })
    },
  }
}
