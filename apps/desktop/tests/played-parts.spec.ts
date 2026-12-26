import { afterEach, describe, expect, it } from 'vitest'
import { identityProtocol } from '@omne-harness/identity-protocol'
import { accessProtocol } from '@omne-harness/public-contract'
import { Hono } from 'hono'
import { createForwarding } from '../src/forwarding/app.ts'
import type { CookieLogin } from '../src/forwarding/login-cookie.ts'
import { MEDIA_ASKS_AT_ONCE, mediaRoutes } from '../src/forwarding/media.ts'
import { createForwardingRules } from '../src/forwarding/rules.ts'
import { connectPageBridge, httpChannel } from '../src/page/bridge.ts'
import { PlayedParts } from '../src/page/played-parts.ts'
import {
  MEDIA_PART_BYTES,
  mediaAddress,
  partAnswerPath,
  type PartAnswer,
  type PartAsk,
} from '../src/shared/media-path.ts'
import { WINDOW_STAMP } from '../src/shared/window-stamp.ts'
import { createStandalone } from '../src/standalone/server.ts'
import { actAsBrowser } from './support/browser-fetch.ts'
import { answered, fakeServer, issued, TENANT_TEXT } from './support/fake-server.ts'
import { listenFetchable } from './support/listen.ts'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const recording = (bytes: number) => Uint8Array.from({ length: bytes }, (_, at) => at % 251)

/** One host, and the pages people have open on it: each person with their own cookies. */
async function host() {
  const server = fakeServer()
  let proofs = 0
  server.answer('identity/v1 issue-login', () => {
    const report = issued()
    if (report.kind !== 'answered') return report
    return answered('succeeded', {
      loginIdentifier: 'someone',
      issuedAt: '2026-11-13T06:00:00Z',
      tenantId: TENANT_TEXT,
      loginProof: `proof-${String((proofs += 1))}`,
      loginId: 'lgn_00000000000000000000000002',
    })
  })
  const { host: standalone, port } = await listenFetchable(() =>
    createStandalone({
      forwarding: createForwarding({
        rules: createForwardingRules({
          connect: server.connect,
          contracts: [accessProtocol, identityProtocol],
        }),
      }),
    }),
  )
  cleanups.push(() => standalone.close())
  const origin = `http://127.0.0.1:${String(port)}`
  const plain = globalThis.fetch
  cleanups.push(() => void (globalThis.fetch = plain))
  /** Another browser: what is fetched with it goes with its own cookies. */
  const browser = (): typeof fetch => {
    const was = globalThis.fetch
    globalThis.fetch = plain
    actAsBrowser()
    const own = globalThis.fetch
    globalThis.fetch = was
    return own
  }
  return { origin, browser }
}

async function signedIn() {
  const { origin, browser } = await host()
  const mine = browser()
  globalThis.fetch = mine
  const parts = new PlayedParts()
  const bridge = await connectPageBridge(httpChannel(origin, undefined, parts))
  cleanups.push(() => bridge.close())
  expect(await bridge.login({ loginIdentifier: 'a', credential: 'b' })).toBe('signed-in')
  const play = async (bytes: Uint8Array, over: Partial<{ fails: boolean }> = {}) => {
    const asked: (readonly [number, number])[] = []
    const made = parts.addressOf({
      mediaType: 'audio/wav',
      bytes: bytes.byteLength,
      read: async ({ from, to }) => {
        asked.push([from, to])
        return over.fails === true ? null : bytes.slice(from, to)
      },
    })
    if (made === null) throw new Error('no address')
    expect(await made.ready).toBe(true)
    return { ...made, asked, url: `${origin}${made.url}` }
  }
  const get = (url: string, range?: string, more: Record<string, string> = {}) =>
    fetch(url, { headers: { ...(range === undefined ? {} : { range }), ...more } })
  return { origin, browser, mine, play, get }
}

describe('an address a recording is played from', () => {
  it('gives the part that is asked for and has only that read, a piece at a time however much is wanted', async () => {
    const { play, get } = await signedIn()
    const bytes = recording(3 * MEDIA_PART_BYTES + 10)
    const { url, asked } = await play(bytes)
    const near = await get(url, 'bytes=2000000-2000099')
    expect([
      near.status,
      near.headers.get('content-range'),
      near.headers.get('content-type'),
    ]).toEqual([206, `bytes 2000000-2000099/${String(bytes.byteLength)}`, 'audio/wav'])
    expect(new Uint8Array(await near.arrayBuffer())).toEqual(bytes.slice(2_000_000, 2_000_100))
    const open = await get(url, 'bytes=0-')
    expect((await open.arrayBuffer()).byteLength).toBe(MEDIA_PART_BYTES)
    const last = await get(url, `bytes=${String(3 * MEDIA_PART_BYTES)}-`)
    expect((await last.arrayBuffer()).byteLength).toBe(10)
    expect((await get(url, `bytes=${String(bytes.byteLength)}-`)).status).toBe(416)
    expect((await get(url)).status).toBe(416)
    expect(asked).toEqual([
      [2_000_000, 2_000_100],
      [0, MEDIA_PART_BYTES],
      [3 * MEDIA_PART_BYTES, bytes.byteLength],
    ])
  })

  it('answers nothing once it is closed, or when what it reads cannot be read', async () => {
    const { play, get } = await signedIn()
    const one = await play(recording(100))
    expect((await get(one.url, 'bytes=0-')).status).toBe(206)
    one.close()
    expect((await get(one.url, 'bytes=0-')).status).toBe(404)
    const broken = await play(recording(100), { fails: true })
    expect((await get(broken.url, 'bytes=0-')).status).toBe(404)
    expect((await get(broken.url.replace(/[^/]+$/u, 'another'), 'bytes=0-')).status).toBe(404)
  })

  it('is of whoever signed in there: not of another login, nor of nobody', async () => {
    const { origin, browser, play, mine } = await signedIn()
    const { url } = await play(recording(100))
    const [stranger, other] = [browser(), browser()]
    const range = { headers: { range: 'bytes=0-' } }
    expect((await stranger(url, range)).status).toBe(401)
    globalThis.fetch = other
    const bridge = await connectPageBridge(httpChannel(origin))
    cleanups.push(() => bridge.close())
    expect(await bridge.login({ loginIdentifier: 'c', credential: 'd' })).toBe('signed-in')
    globalThis.fetch = mine
    const theirs = await other(url, range)
    expect([theirs.status, (await theirs.arrayBuffer()).byteLength]).toEqual([404, 0])
    expect((await mine(url, range)).status).toBe(206)
  })

  it('is for a player of this page and nothing else', async () => {
    const { play, get } = await signedIn()
    const { url } = await play(recording(100))
    const as = async (site: string, dest: string) =>
      (await get(url, 'bytes=0-', { 'sec-fetch-site': site, 'sec-fetch-dest': dest })).status
    expect(await as('same-origin', 'audio')).toBe(206)
    expect(await as('same-origin', 'video')).toBe(206)
    for (const [site, dest] of [
      ['cross-site', 'audio'],
      ['same-site', 'video'],
      ['same-origin', 'document'],
      ['same-origin', 'empty'],
      ['none', 'document'],
    ] as const)
      expect(await as(site, dest), `${site} ${dest}`).toBe(403)
  })
})

/** The routes alone, with a page that answers when it is told to. */
function routes(answerMs?: number) {
  const app = new Hono<{ Variables: { login: CookieLogin | undefined } }>()
  let proof = 'mine'
  app.use(async (c, next) => {
    c.set('login', { proof } as CookieLogin)
    await next()
  })
  const asks: PartAsk[] = []
  let isThere = true
  const media = mediaRoutes(
    app,
    {
      ask: (_page, ask) => {
        if (isThere) asks.push(ask)
        return isThere
      },
      readBody: async request => new Uint8Array(await request.arrayBuffer()),
    },
    answerMs,
  )
  const get = (id = 'rec', window?: string, signal?: AbortSignal, page = 'page') =>
    app.request(mediaAddress(page, id), {
      headers: { range: 'bytes=0-9', ...(window !== undefined && { [WINDOW_STAMP]: window }) },
      ...(signal !== undefined && { signal }),
    })
  const answer = (ask: PartAsk, given: PartAnswer, window?: string, page = 'page') =>
    app.request(partAnswerPath(page, ask, given), {
      method: 'POST',
      ...(window !== undefined && { headers: { [WINDOW_STAMP]: window } }),
      ...(given.kind === 'part' && { body: new Uint8Array(given.bytes) }),
    })
  const part = (over: Partial<Extract<PartAnswer, { kind: 'part' }>> = {}): PartAnswer => ({
    kind: 'part',
    bytes: recording(10),
    total: 100,
    mediaType: 'audio/wav',
    ...over,
  })
  return {
    asks,
    get,
    ranged: (range: string) => app.request(mediaAddress('page', 'rec'), { headers: { range } }),
    fate: async (id: string) =>
      (
        (await (await app.request(mediaAddress('page', id), { method: 'POST' })).json()) as {
          last: unknown
        }
      ).last,
    answer,
    part,
    media,
    as: (next: string) => void (proof = next),
    leave: () => void (isThere = false),
  }
}
const asked = async (asks: readonly unknown[], count: number) => {
  for (let round = 0; asks.length < count && round < 100; round += 1)
    await new Promise(resolve => setTimeout(resolve, 1))
}

describe('what became of the last part asked for, as the player cannot tell why it has none', () => {
  it.each<readonly [string, (made: { close: () => void; url: string }) => void, boolean, boolean]>([
    ['it came', () => undefined, false, true],
    ['the page could not read it', () => undefined, true, false],
  ])('%s', async (_, before, fails, arrived) => {
    const { play, get } = await signedIn()
    const made = await play(recording(100), { fails })
    expect(await made.arrived()).toBe(false)
    before(made)
    await get(made.url, 'bytes=0-9')
    expect(await made.arrived()).toBe(arrived)
  })

  it('it was turned away for want of room, it came too late, and it did come after that', async () => {
    const w = routes(30)
    const many = Array.from({ length: MEDIA_ASKS_AT_ONCE }, () => w.get('other'))
    await asked(w.asks, MEDIA_ASKS_AT_ONCE)
    expect((await w.get('rec')).status).toBe(503)
    expect(await w.fate('rec')).toBe('busy')
    await Promise.all(many)
    expect(await w.fate('other')).toBe('late')
    const next = w.get('rec')
    await asked(w.asks, MEDIA_ASKS_AT_ONCE + 1)
    await w.answer(w.asks.at(-1)!, w.part())
    await next
    expect(await w.fate('rec')).toBe('part')
  })

  it('one the player gave up says nothing of the line, an earlier one nothing over a later one, and another login is told nothing', async () => {
    const w = routes()
    const first = w.get()
    await asked(w.asks, 1)
    const second = w.get()
    await asked(w.asks, 2)
    await w.answer(w.asks[1]!, w.part())
    await second
    await w.answer(w.asks[0]!, { kind: 'none' })
    await first
    expect(await w.fate('rec')).toBe('part')
    const player = new AbortController()
    const left = Promise.resolve(w.get('rec', undefined, player.signal))
    await asked(w.asks, 3)
    player.abort()
    await left.catch(() => undefined)
    expect(await w.fate('rec')).toBe('part')
    w.as('theirs')
    expect(await w.fate('rec')).toBeNull()
    w.as('mine')
    w.media.pageLeft('page')
    expect(await w.fate('rec')).toBeNull()
  })
})

describe('what is on its way', () => {
  it.each<readonly [string, string | undefined, string | undefined, number]>([
    ['in the window that asked', 'w1', 'w1', 206],
    ['in another window', 'w1', 'w2', 404],
    ['where the host tells no window of the asker', undefined, 'w1', 206],
    ['where the host tells no window of the page', 'w1', undefined, 206],
  ])('answered by the same login %s', async (_, asking, answering, status) => {
    const w = routes()
    const got = w.get('rec', asking)
    await asked(w.asks, 1)
    expect((await w.answer(w.asks[0]!, w.part(), answering)).status).toBe(
      status === 206 ? 204 : 403,
    )
    expect((await got).status).toBe(status)
  })

  it('is of its own page: one that is full or leaves is nothing to another', async () => {
    const w = routes()
    const full = Array.from({ length: MEDIA_ASKS_AT_ONCE }, () => w.get())
    await asked(w.asks, MEDIA_ASKS_AT_ONCE)
    const other = w.get('rec', undefined, undefined, 'other')
    await asked(w.asks, MEDIA_ASKS_AT_ONCE + 1)
    w.media.pageLeft('page')
    expect(new Set((await Promise.all(full)).map(({ status }) => status))).toEqual(new Set([404]))
    await w.answer(w.asks.at(-1)!, w.part(), undefined, 'other')
    expect((await other).status).toBe(206)
  })

  it('goes out as a recording that is kept nowhere, runs nothing and is for this origin', async () => {
    const w = routes()
    const got = w.get()
    await asked(w.asks, 1)
    await w.answer(w.asks[0]!, w.part())
    const { headers } = await got
    expect(
      [
        'cache-control',
        'x-content-type-options',
        'content-security-policy',
        'cross-origin-resource-policy',
      ].map(name => headers.get(name)),
    ).toEqual(['no-store', 'nosniff', "default-src 'none'; sandbox", 'same-origin'])
  })

  it.each(['bytes=5-4', 'bytes=-5', 'bytes=0-9,20-29', 'items=0-9', ' bytes=0-9x'])(
    'a range written as %s asks the page for nothing',
    async range => {
      const w = routes()
      expect((await w.ranged(range)).status).toBe(416)
      expect(w.asks).toEqual([])
    },
  )

  it('is only so much at once for a page, and there is room again once one is answered', async () => {
    const w = routes()
    const under = Array.from({ length: MEDIA_ASKS_AT_ONCE }, () => w.get())
    await asked(w.asks, MEDIA_ASKS_AT_ONCE)
    expect((await w.get()).status).toBe(503)
    expect((await w.answer(w.asks[0]!, w.part())).status).toBe(204)
    expect((await under[0]!).status).toBe(206)
    const next = w.get()
    await asked(w.asks, MEDIA_ASKS_AT_ONCE + 1)
    await w.answer(w.asks.at(-1)!, w.part())
    expect((await next).status).toBe(206)
    w.media.pageLeft('page')
    expect((await Promise.all(under.slice(1))).map(({ status }) => status)).toEqual(
      Array.from({ length: MEDIA_ASKS_AT_ONCE - 1 }, () => 404),
    )
  })

  it('ends when nobody answers, when the player gives up, and when there is no page', async () => {
    const w = routes(20)
    expect((await w.get()).status).toBe(504)
    expect((await w.answer(w.asks[0]!, w.part())).status).toBe(404)
    const player = new AbortController()
    const left = Promise.resolve(w.get('rec', undefined, player.signal))
    await asked(w.asks, 2)
    player.abort()
    await left.catch(() => undefined)
    expect((await w.answer(w.asks[1]!, w.part())).status).toBe(404)
    w.leave()
    expect((await w.get()).status).toBe(404)
  })

  it.each<readonly [string, PartAnswer]>([
    [
      'is shorter than it was asked for',
      { kind: 'part', bytes: recording(9), total: 100, mediaType: 'audio/wav' },
    ],
    [
      'would run as a page',
      { kind: 'part', bytes: recording(10), total: 100, mediaType: 'text/html' },
    ],
    ['says it is past an end that is further on', { kind: 'past', total: 100 }],
  ])('an answer that %s is not passed on', async (_, wrong) => {
    const w = routes()
    const got = w.get()
    await asked(w.asks, 1)
    expect((await w.answer(w.asks[0]!, wrong)).status).toBe(400)
    expect((await got).status).toBe(404)
  })

  it('is answered by the login and the window that asked, for that page and that recording', async () => {
    const w = routes()
    const one = w.get('rec', '1')
    await asked(w.asks, 1)
    const ask = w.asks[0]!
    expect((await w.answer(ask, w.part(), '1', 'other')).status).toBe(404)
    expect((await w.answer({ ...ask, id: 'other' }, w.part(), '1')).status).toBe(404)
    expect((await w.answer(ask, w.part(), '2')).status).toBe(403)
    expect((await one).status).toBe(404)
    const two = w.get('rec', '1')
    await asked(w.asks, 2)
    w.as('theirs')
    expect((await w.answer(w.asks[1]!, w.part(), '1')).status).toBe(403)
    expect((await two).status).toBe(404)
  })
})

it('where the forwarding layer has no addresses there is none, and one that is there closes by itself alone', () => {
  const parts = new PlayedParts(() => 'id')
  const played = { mediaType: 'audio/wav', bytes: 1, read: async () => null }
  expect(parts.addressOf(played)).toBeNull()
  parts.follow({
    page: 'p',
    playsParts: () => false,
    open: async () => true,
    arrived: async () => true,
  })
  expect(parts.addressOf(played)).toBeNull()
  parts.follow({
    page: 'p',
    playsParts: () => true,
    open: async () => true,
    arrived: async () => true,
  })
  expect(parts.addressOf(played)?.url).toBe('/bridge/media/p/id')
})
