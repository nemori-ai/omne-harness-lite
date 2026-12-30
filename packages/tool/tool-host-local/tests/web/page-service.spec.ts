import { fail } from '@omne-harness/operation-result'
import { createWebAccess, readThrough, type PageService } from '@omne-harness/tool-host-local/web'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'

const WORDS = 'The seasonal performance factor was 2.8 in the field trial. '.repeat(10)
const never = () => new AbortController().signal
const open: (() => void)[] = []
afterEach(() => {
  for (const close of open.splice(0)) close()
})

async function serving(answer: (request: IncomingMessage) => [number, string, string]) {
  const server = createServer((request, response) => {
    const [status, type, body] = answer(request)
    response.writeHead(status, { 'content-type': type }).end(body)
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  open.push(() => server.close())
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`
}
const service = (target: string, more: Partial<PageService> = {}): PageService => ({
  target,
  timeoutMs: 5000,
  maxBodyBytes: 100_000,
  allowInsecureHttp: true,
  ...more,
})
const answered = (data: unknown, code = 200) => JSON.stringify({ code, data })
const PAGE = 'https://example.org/trial'

describe('a page read through a service', () => {
  it('sends the address and the key alone, and gives the text with the host that read it', async () => {
    const heard: unknown[] = []
    const target = await serving(request => {
      heard.push([request.method, request.headers['authorization'], request.headers['cookie']])
      return [200, 'application/json', answered({ url: `${PAGE}/full`, content: WORDS })]
    })
    const credential = { header: 'authorization', value: 'Bearer k' }
    expect(await readThrough(service(target, { credential }), PAGE, never())).toEqual({
      finalUrl: `${PAGE}/full`,
      mediaType: 'text/markdown',
      markdown: WORDS,
      truncated: false,
      readBy: new URL(target).host,
    })
    expect(heard).toEqual([['POST', 'Bearer k', undefined]])
  })

  it.each([
    ['a refusal', [402, 'application/json', answered({ content: WORDS })]],
    ['an answer that is not JSON', [200, 'text/html', WORDS]],
    ['broken JSON', [200, 'application/json', '{']],
    ['a failure told inside the answer', [200, 'application/json', answered(null, 422)]],
    [
      'a page the site refused to it too',
      [
        200,
        'application/json',
        answered({ content: WORDS, warning: 'Target URL returned error 403: Forbidden' }),
      ],
    ],
    ['next to no text', [200, 'application/json', answered({ content: 'Loading' })]],
    [
      'a check for robots',
      [200, 'application/json', answered({ content: `Just a moment... ${'. '.repeat(200)}` })],
    ],
    ['more than is taken', [200, 'application/json', answered({ content: 'x'.repeat(200_000) })]],
  ] as const)('gives nothing for %s', async (_, answer) => {
    const target = await serving(() => [...answer])
    expect(await readThrough(service(target), PAGE, never())).toBeUndefined()
  })

  it('sends nothing over plain http unless that is allowed, and gives nothing when none answers', async () => {
    let asked = 0
    const target = await serving(() => {
      asked += 1
      return [200, 'application/json', answered({ content: WORDS })]
    })
    const plain = service(target, { allowInsecureHttp: false })
    expect(await readThrough(plain, PAGE, never())).toBeUndefined()
    expect(asked).toBe(0)
    expect(await readThrough(service('http://127.0.0.1:1/'), PAGE, never())).toBeUndefined()
  })
})

describe('Web fetch with another way to read a page', () => {
  const HTML = 'text/html'
  const long = `<p>${WORDS}</p>`
  async function fetched(status: number, body: string, host = 'pages.example.org') {
    const proxy = createServer()
    const site = new URL(await serving(() => [status, HTML, body]))
    proxy.on('connect', async (_request, socket) => {
      const { connect } = await import('node:net')
      const up = connect(Number(site.port), '127.0.0.1', () => {
        socket.write('HTTP/1.1 200 OK\r\n\r\n')
        up.pipe(socket).pipe(up)
      })
      up.on('error', () => socket.destroy())
      socket.on('error', () => up.destroy())
    })
    await new Promise<void>(done => proxy.listen(0, '127.0.0.1', done))
    open.push(() => proxy.close())
    const asked: string[] = []
    const web = createWebAccess({
      search: async () => fail({ kind: 'unconfigured' }),
      fetch: {
        maxRedirects: 2,
        timeoutMs: 5000,
        maxBodyBytes: 100_000,
        proxy: `http://127.0.0.1:${String((proxy.address() as AddressInfo).port)}`,
      },
      elsewhere: async url => {
        asked.push(url)
        return url.includes('nowhere')
          ? undefined
          : { finalUrl: url, mediaType: 'text/markdown', markdown: 'read', truncated: false }
      },
    })
    return { asked, answer: await web.fetch({ url: `http://${host}/a` }, never()) }
  }

  it.each([
    [403, ''],
    [429, ''],
    [503, ''],
    [200, '<p>&nbsp;</p>'],
    [200, `<p>Just a moment...</p>${'<p>wait</p>'.repeat(60)}`],
  ])('asks there when the site answers %i %s', async (status, body) => {
    const { asked, answer } = await fetched(status, body)
    expect(asked).toEqual(['http://pages.example.org/a'])
    expect(answer).toHaveProperty('ok.markdown', 'read')
  })

  it.each([
    [200, long, 'pages.example.org'],
    [401, '', 'pages.example.org'],
    [404, '', 'pages.example.org'],
    [403, '', 'wiki.internal'],
    [403, '', 'wiki'],
    [403, '', '10.0.0.8'],
  ])('does not ask for %i %s at %s', async (status, body, host) => {
    expect((await fetched(status, body, host)).asked).toEqual([])
  })

  it('keeps the answer of the site when there is nothing there either', async () => {
    const { asked, answer } = await fetched(403, '', 'nowhere.example.org')
    expect(asked).toHaveLength(1)
    expect(answer).toEqual({ failure: { kind: 'upstream', status: 403 } })
  })
})
