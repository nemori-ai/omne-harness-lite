import { getEventListeners } from 'node:events'
import { describe, expect, it } from 'vitest'
import { writeJsonText } from '@omne-harness/json-text'
import { metadataFetcher } from '../src/authorization.ts'
import { HttpLine } from '../src/http-line.ts'

describe('the HTTP line and the signals it is given', () => {
  it('a write nobody waits for leaves no abort listener on the signal once its answer is read', async () => {
    const line = new HttpLine(
      'http://peer.test/mcp',
      async () => new Response(null, { status: 202 }),
    )
    const controller = new AbortController()
    for (let round = 0; round < 50; round += 1) {
      const exchange = await line.send(
        { text: '{}', headers: new Headers(), parameters: new Map(), secrets: [] },
        controller.signal,
      )
      expect(exchange.kind).toBe('stream')
      if (exchange.kind === 'stream') for await (const message of exchange.messages) void message
    }
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
    await line.close()
  })
})

function fetchFailure(code: unknown): Error {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('socket'), { code }),
  })
}

const failsWith =
  (error: unknown): typeof fetch =>
  async () => {
    throw error
  }

const NEVER_MADE = [
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EADDRNOTAVAIL',
  'UND_ERR_CONNECT_TIMEOUT',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'ERR_SSL_WRONG_VERSION_NUMBER',
  'ERR_SSL_',
]

const MAY_HAVE_LEFT: readonly unknown[] = [
  fetchFailure('ECONNRESET'),
  fetchFailure('UND_ERR_SOCKET'),
  fetchFailure('ETIMEDOUT'),
  fetchFailure('EPIPE'),
  fetchFailure('UND_ERR_HEADERS_TIMEOUT'),
  fetchFailure('UND_ERR_BODY_TIMEOUT'),
  fetchFailure('econnrefused'),
  fetchFailure('ECONNREFUSED '),
  fetchFailure('ERR_SSL'),
  fetchFailure('ERR_TLS_CERT'),
  fetchFailure(7),
  fetchFailure({ toString: () => 'ECONNREFUSED' }),
  fetchFailure(undefined),
  new TypeError('fetch failed'),
  Object.assign(new TypeError('fetch failed'), { cause: 'ECONNREFUSED' }),
  Object.assign(new TypeError('fetch failed'), { cause: null }),
  Object.assign(new TypeError('fetch failed'), { cause: { message: 'no code' } }),
  { cause: { code: 'ECONNREFUSED' } },
  'ECONNREFUSED',
]

describe('which failures of a request the HTTP line reports as not made (T8 X01)', () => {
  const target = 'http://peer.test/mcp'
  const message = { text: '{}', headers: new Headers(), parameters: new Map(), secrets: [] }

  it('reports each code of a connection that was never made as unsent, on a POST and on the GET of the fallback', async () => {
    for (const code of NEVER_MADE) {
      const line = new HttpLine(target, failsWith(fetchFailure(code)))
      const live = new AbortController().signal
      expect(await line.send(message, live), `POST, ${code}`).toEqual({ kind: 'unsent' })
      expect(await line.openGet(message, live), `GET, ${code}`).toEqual({ kind: 'unsent' })
      await line.close()
    }
  })

  it('reports any other failure as aborted on a POST and as unavailable on the GET', async () => {
    for (const error of MAY_HAVE_LEFT) {
      const line = new HttpLine(target, failsWith(error))
      const live = new AbortController().signal
      expect(await line.send(message, live), `POST, ${String(error)}`).toEqual({ kind: 'aborted' })
      expect(await line.openGet(message, live), `GET, ${String(error)}`).toEqual({
        kind: 'unavailable',
      })
      await line.close()
    }
  })

  it('reports a request whose signal fired as aborted whatever the failure says', async () => {
    const line = new HttpLine(target, failsWith(fetchFailure('ECONNREFUSED')))
    const fired = AbortSignal.abort()
    expect(await line.send(message, fired)).toEqual({ kind: 'aborted' })
    await line.close()
  })

  it('reports a line that is closed as unsent on a POST and as unavailable on the GET, without a request', async () => {
    let requests = 0
    const line = new HttpLine(target, async () => {
      requests += 1
      return new Response(null, { status: 202 })
    })
    await line.close()
    const live = new AbortController().signal
    expect(await line.send(message, live)).toEqual({ kind: 'unsent' })
    expect(await line.openGet(message, live)).toEqual({ kind: 'unavailable' })
    expect(requests).toBe(0)
  })
})

it('the parameters of a request are in the address of the POST, of the GET and of the endpoint an SSE stream names, which keeps its own', async () => {
  const asked: string[] = []
  const line = new HttpLine('http://peer.test/mcp?tier=1', async input => {
    asked.push(String(input))
    return new Response('event: endpoint\ndata: /m\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    })
  })
  const live = new AbortController().signal
  const request = {
    text: '{}',
    headers: new Headers(),
    parameters: new Map([['key', 's&1']]),
    secrets: ['s&1'],
  }
  await line.send(request, live)
  const opened = await line.openGet(request, live)
  if (opened.kind !== 'stream') throw new Error('the stream did not open')
  opened.enter('http://peer.test/m?session=1')
  await line.send(request, live)
  await line.close()
  expect(asked).toEqual([
    'http://peer.test/mcp?tier=1&key=s%261',
    'http://peer.test/mcp?tier=1&key=s%261',
    'http://peer.test/m?session=1&key=s%261',
  ])
})

describe('the fetch of protected resource metadata (T4)', () => {
  const BYTE_LIMIT_TEXT = 16_777_216
  const never = new AbortController().signal
  const document = { authorization_servers: ['https://issuer.test'], scopes_supported: ['a'] }
  const answering =
    (response: () => Response): typeof fetch =>
    async () =>
      response()

  it('reads a 200 answer that holds JSON as the tree of the text, with the request the contract names', async () => {
    const seen: { url: string | URL | Request; init: RequestInit | undefined }[] = []
    const fetchFn: typeof fetch = async (url, init) => {
      seen.push({ url, init })
      return new Response(JSON.stringify(document), { status: 200 })
    }
    const signal = new AbortController().signal
    const read = await metadataFetcher(fetchFn)('https://peer.test/.well-known/x', signal)
    expect(read === undefined ? undefined : writeJsonText(read)).toBe(JSON.stringify(document))
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe('https://peer.test/.well-known/x')
    expect(seen[0]?.init?.method).toBe('GET')
    expect(seen[0]?.init?.redirect).toBe('manual')
    expect(seen[0]?.init?.signal).toBe(signal)
    expect(new Headers(seen[0]?.init?.headers).get('accept')).toBe('application/json')
    expect([...new Headers(seen[0]?.init?.headers).keys()]).toEqual(['accept'])
  })

  it('reads nothing from any status but 200, even when the body holds the document', async () => {
    for (const status of [201, 202, 206, 301, 302, 400, 401, 403, 404, 500, 503]) {
      const fetchFn = answering(() => new Response(JSON.stringify(document), { status }))
      expect(
        await metadataFetcher(fetchFn)('https://p.test/m', never),
        String(status),
      ).toBeUndefined()
    }
    const empty = answering(() => new Response(null, { status: 204 }))
    expect(await metadataFetcher(empty)('https://p.test/m', never)).toBeUndefined()
  })

  it('cancels the body of an answer it did not read', async () => {
    for (const status of [301, 404, 500]) {
      let cancelled = false
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(document)))
        },
        cancel() {
          cancelled = true
        },
      })
      const fetchFn = answering(() => new Response(body, { status }))
      expect(await metadataFetcher(fetchFn)('https://p.test/m', never)).toBeUndefined()
      expect(cancelled, `the body of ${status} is cancelled`).toBe(true)
    }
  })

  it('reads nothing when the request fails, when the text is not JSON, or when the answer is empty', async () => {
    const fetchOf = (response: () => Response) => metadataFetcher(answering(response))
    expect(
      await metadataFetcher(failsWith(fetchFailure('ECONNREFUSED')))('https://p/m', never),
    ).toBeUndefined()
    expect(
      await fetchOf(() => new Response('{"a":', { status: 200 }))('https://p/m', never),
    ).toBeUndefined()
    expect(
      await fetchOf(() => new Response('', { status: 200 }))('https://p/m', never),
    ).toBeUndefined()
    expect(
      await fetchOf(() => new Response(null, { status: 200 }))('https://p/m', never),
    ).toBeUndefined()
    expect(
      await fetchOf(() => new Response('{} trailing', { status: 200 }))('https://p/m', never),
    ).toBeUndefined()
  })

  it('reads a body of exactly the byte bound and nothing from one byte above it', async () => {
    const quoted = (bytes: number) => `"${'a'.repeat(bytes - 2)}"`
    const atBound = await metadataFetcher(
      answering(() => new Response(quoted(BYTE_LIMIT_TEXT), { status: 200 })),
    )('https://p/m', never)
    expect(atBound?.kind).toBe('string')
    let cancelled = false
    const above = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(quoted(BYTE_LIMIT_TEXT)))
        controller.enqueue(new TextEncoder().encode(' '))
      },
      cancel() {
        cancelled = true
      },
    })
    expect(
      await metadataFetcher(answering(() => new Response(above, { status: 200 })))(
        'https://p/m',
        never,
      ),
    ).toBeUndefined()
    expect(cancelled).toBe(true)
  })
})
