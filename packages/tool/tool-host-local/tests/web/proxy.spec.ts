import { createServer, type Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { fetchBytes, fetchPage } from '@omne-harness/tool-host-local/web'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { startWebFixture, type WebFixture } from './fixture.ts'

const WHO = `Basic ${Buffer.from('gym:pass word').toString('base64')}`
const never = () => new AbortController().signal
let fixture: WebFixture
let proxy: Server
let tunnels: string[]
let address: string

beforeAll(async () => {
  fixture = await startWebFixture()
  proxy = createServer((_, response) => response.writeHead(405).end())
  proxy.on('connect', (request, client, head) => {
    tunnels.push(request.url ?? '')
    if (request.headers['proxy-authorization'] !== WHO || request.url?.startsWith('refused.test')) {
      client.end('HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n')
      return
    }
    const upstream = connect(Number(new URL(fixture.origin).port), '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      upstream.pipe(client).pipe(upstream)
    })
    client.on('error', () => upstream.destroy())
  })
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve))
  address = `http://gym:pass%20word@127.0.0.1:${String((proxy.address() as AddressInfo).port)}`
})
beforeEach(() => {
  tunnels = []
})
afterAll(async () => {
  await fixture.close()
  proxy.closeAllConnections()
  await new Promise(resolve => proxy.close(resolve))
})
const limits = (given = address) => ({
  maxRedirects: 5,
  timeoutMs: 5000,
  maxBodyBytes: 1_000_000,
  proxy: given,
})

it('goes out through the proxy the deployment names, and leaves the name of the host to it', async () => {
  const page = await fetchPage({ url: 'http://pages.test/plain' }, limits(), never())
  expect(page).toMatchObject({
    ok: { finalUrl: 'http://pages.test/plain', markdown: 'plain 文本\nline 2' },
  })
  const bytes = await fetchBytes({ url: 'http://files.test/plain' }, limits(), never())
  expect(bytes).toMatchObject({ ok: { mediaType: 'text/plain' } })
  expect(tunnels).toEqual(['pages.test:80', 'files.test:80'])
})

it('says the proxy refused, without its address or the credential in it', async () => {
  const answer = await fetchPage({ url: 'http://refused.test/plain' }, limits(), never())
  expect(answer).toMatchObject({ failure: { kind: 'network' } })
  expect(JSON.stringify(answer)).not.toMatch(/pass|127\.0\.0\.1/u)
})
