import type { Context } from '@deepseek-ai/cordis'
import { webAccessOf } from '@omne-harness/tool-definitions'
import { createServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { bindReleaseWeb, type WebBindingConfig } from '../../../src/rows/tool-bindings/web.ts'
import { settingsSecretCustodyKey } from '../../../src/rows/secret-custody/index.ts'
import { webSearchConfigurationsKey } from '../../../src/rows/web-search/index.ts'
import { fixtureTenant } from '../../entry/support.ts'
import { forwardWorld } from '../../entry/tool-forward-support.ts'
import { webScope } from './web-scope.ts'

const WORDS = 'The seasonal performance factor was 2.8 in the field trial. '.repeat(10)
const PAGE = 'http://journal.example.org/paper'
const open: (() => unknown)[] = []
afterEach(async () => {
  for (const close of open.splice(0)) await close()
})

async function listening(server: ReturnType<typeof createServer>): Promise<number> {
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  open.push(() => server.close())
  return (server.address() as AddressInfo).port
}

/** A site that turns every reader away, reached through a proxy, and a service that reads its pages. */
async function world(kept: Readonly<{ on: boolean; key?: string }>) {
  const asked: unknown[] = []
  const site = await listening(createServer((_, response) => void response.writeHead(403).end()))
  const reader = await listening(
    createServer((request, response) => {
      const parts: Buffer[] = []
      request.on('data', (part: Buffer) => parts.push(part))
      request.on('end', () => {
        asked.push([request.headers.authorization, JSON.parse(Buffer.concat(parts).toString())])
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ code: 200, data: { url: PAGE, content: WORDS } }))
      })
    }),
  )
  const proxy = createServer()
  proxy.on('connect', (_, socket) => {
    const up = connect(site, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 OK\r\n\r\n')
      up.pipe(socket).pipe(up)
    })
    for (const each of [up, socket]) each.on('error', () => undefined)
  })
  const config: WebBindingConfig = {
    search: { timeoutMs: 2000, allowInsecureHttp: true },
    fetch: {
      maxRedirects: 1,
      timeoutMs: 5000,
      maxBodyBytes: 65_536,
      proxy: `http://127.0.0.1:${String(await listening(proxy))}`,
    },
  }
  const w = await forwardWorld()
  open.push(() => w.close())
  const services: Readonly<Record<string, unknown>> = {
    [webSearchConfigurationsKey]: {
      reading: async () =>
        kept.on
          ? {
              holding: { asset: { name: 'Jina' } },
              configuration: {
                readingTarget: `http://127.0.0.1:${String(reader)}/`,
                credentials: [{ item: 'apiKey' }],
              },
              credential: { key: 'jina', header: 'authorization', scheme: 'bearer' },
            }
          : undefined,
    },
    [settingsSecretCustodyKey]: {
      use: () => (kept.key === undefined ? 'missing' : { kind: 'secret', value: kept.key }),
    },
  }
  const ctx = { get: (key: string) => services[key] } as unknown as Context
  const parent = {
    principal: w.principal,
    tenant: w.tenant,
    call: w.call,
    request: w.request('Web'),
  }
  const read = async (more: object = {}) => {
    const { context } = bindReleaseWeb(ctx, { ...parent, ...more }, webScope(), config)
    return webAccessOf(context)?.fetch({ url: PAGE }, context.signal)
  }
  return { asked, read }
}
const WITHHELD = { failure: { kind: 'upstream', status: 403 } }

it('a page the site withholds is read by the service the tenant turned on, with the key of that tenant', async () => {
  const { asked, read } = await world({ on: true, key: 'k' })
  expect(await read()).toMatchObject({ ok: { finalUrl: PAGE, markdown: WORDS } })
  expect(asked).toEqual([['Bearer k', { url: PAGE }]])
})

it('its address is told to no one while that is off, while there is no key, and for a caller of another tenant', async () => {
  const off = await world({ on: false, key: 'k' })
  expect(await off.read()).toEqual(WITHHELD)
  const keyless = await world({ on: true })
  expect(await keyless.read()).toEqual(WITHHELD)
  const other = await world({ on: true, key: 'k' })
  expect(await other.read({ tenant: fixtureTenant('b') })).toEqual(WITHHELD)
  expect([off.asked, keyless.asked, other.asked]).toEqual([[], [], []])
})
