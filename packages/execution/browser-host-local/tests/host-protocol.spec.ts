import { PassThrough } from 'node:stream'
import { finished } from 'node:stream/promises'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import type { BrowserCookie, LivePicture, PageQuestion } from '@omne-harness/browser'
import {
  HOST_DATA_SWITCH,
  HOST_LIMITS,
  eachMessage,
  eachPicture,
  readHostMessage,
  readPageEvent,
  type HostMessage,
  type HostNews,
  type HostPageEvent,
} from '../src/host-protocol.ts'
import { normalizeBrowserProxy } from '../src/proxy.ts'

const within = (limit: number) => fc.string({ maxLength: limit })
const ask = fc.nat()
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

const cookie: fc.Arbitrary<BrowserCookie> = fc.record({
  name: within(64),
  value: within(HOST_LIMITS.cookieText - 64),
  domain: within(HOST_LIMITS.cookieAttribute),
  hostOnly: fc.boolean(),
  path: within(HOST_LIMITS.cookieAttribute),
  secure: fc.boolean(),
  httpOnly: fc.boolean(),
  sameSite: fc.constantFrom('unspecified', 'no_restriction', 'lax', 'strict'),
  expires: fc.option(fc.double({ min: 0, max: 4e9, noNaN: true }), { nil: null }),
})
const cookies = fc.array(cookie, { maxLength: 8 })

const storageOrigin = fc.record({
  origin: within(HOST_LIMITS.url),
  items: fc.dictionary(within(16), within(32), { maxKeys: 4 }),
})
const storageOrigins = fc.array(storageOrigin, { maxLength: 3 })

const pageEvent: fc.Arbitrary<HostPageEvent> = fc.oneof(
  within(HOST_LIMITS.url).map(url => ({ kind: 'navigated' as const, url })),
  within(HOST_LIMITS.url).map(url => ({ kind: 'window-refused' as const, url })),
  within(HOST_LIMITS.url).map(url => ({ kind: 'download-refused' as const, url })),
  within(HOST_LIMITS.message).map(message => ({ kind: 'dialog-closed' as const, message })),
  within(HOST_LIMITS.permission).map(permission => ({
    kind: 'permission-refused' as const,
    permission,
  })),
  fc.constant({ kind: 'copy-refused' as const }),
  fc.constant({ kind: 'chooser-refused' as const }),
)

const NOTHING = [
  'close',
  'forget',
  'halt',
  'watch',
  'seen',
  'attend',
  'use',
  'resize',
  'answer',
  'import',
  'import-storage',
  'proxy',
] as const

const size = fc.integer({ min: 0, max: 4096 })
const place = fc.record({ x: fc.integer(), y: fc.integer(), width: size, height: size })
const word = within(HOST_LIMITS.permission)
const question: fc.Arbitrary<PageQuestion> = fc.oneof(
  fc.record({
    kind: fc.constantFrom('alert' as const, 'confirm' as const, 'prompt' as const),
    message: within(HOST_LIMITS.message),
    given: within(HOST_LIMITS.message),
  }),
  fc.constant({ kind: 'leave' as const }),
  fc.record({
    kind: fc.constant('option' as const),
    place,
    options: fc.array(
      fc.record({ label: within(HOST_LIMITS.optionLabel), disabled: fc.boolean() }),
      { maxLength: 4 },
    ),
    chosen: fc.integer({ min: -1, max: 4 }),
  }),
  fc.record({
    kind: fc.constant('value' as const),
    place,
    type: word,
    value: word,
    min: word,
    max: word,
    step: word,
  }),
  fc.record(
    {
      kind: fc.constant('menu' as const),
      place,
      text: within(HOST_LIMITS.selection),
      edits: fc.boolean(),
      link: within(HOST_LIMITS.url),
      image: within(HOST_LIMITS.url),
    },
    { requiredKeys: ['kind', 'place', 'text', 'edits'] },
  ),
  fc.record({
    kind: fc.constant('files' as const),
    several: fc.boolean(),
    directories: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant('download' as const),
    name: within(HOST_LIMITS.fileName),
    bytes: fc.nat(),
    url: within(HOST_LIMITS.url),
  }),
)
const hostNews: fc.Arbitrary<HostNews> = fc.oneof(
  fc
    .record({
      url: within(HOST_LIMITS.url),
      title: within(HOST_LIMITS.title),
      loading: fc.boolean(),
      back: fc.boolean(),
      forward: fc.boolean(),
      width: size,
      height: size,
    })
    .map(face => ({ kind: 'face' as const, face })),
  word.map(cursor => ({ kind: 'cursor' as const, cursor })),
  fc.option(place, { nil: null }).map(where => ({ kind: 'caret' as const, place: where })),
  fc.record({ kind: fc.constant('asked' as const), ask: fc.nat(), question }),
  fc.nat().map(settled => ({ kind: 'settled' as const, ask: settled })),
  fc.string().map(text => ({ kind: 'copied' as const, text })),
  fc.record({
    kind: fc.constant('saved' as const),
    path: within(HOST_LIMITS.path),
    whole: fc.boolean(),
  }),
  within(HOST_LIMITS.message).map(why => ({ kind: 'failed' as const, why })),
  fc.constant({ kind: 'closed' as const }),
)

const message: fc.Arbitrary<HostMessage> = fc.oneof(
  fc.record({
    ask,
    refused: fc.constantFrom('not-ready' as const, 'exiting' as const, 'failed' as const),
  }),
  fc.record({
    ask,
    reply: fc.oneof(
      within(HOST_LIMITS.target).map(target => ({ to: 'open' as const, target })),
      fc.constantFrom(...NOTHING).map(to => ({ to })),
      fc.record({
        to: fc.constant('seat' as const),
        visible: fc.nat(),
        unmuted: fc.nat(),
      }),
      fc.record({ to: fc.constant('facts' as const), url: fc.string(), title: fc.string() }),
      cookies.map(cookies => ({ to: 'export' as const, cookies })),
      storageOrigins.map(origins => ({ to: 'export-storage' as const, origins })),
      fc
        .constantFrom('arrived' as const, 'failed' as const, 'unknown' as const)
        .map(outcome => ({ to: 'load' as const, outcome })),
      fc.jsonValue().map(value => ({ to: 'ask' as const, value: wire(value) })),
      fc.boolean().map(known => ({ to: 'input' as const, known })),
      fc.base64String().map(png => ({ to: 'picture' as const, png })),
    ),
  }),
  fc.nat().map(protocol => ({ event: 'ready' as const, protocol })),
  fc.constantFrom('became-active' as const, 'window-shown' as const).map(which => ({
    event: 'trip' as const,
    which,
  })),
  fc.record({
    event: fc.constant('page' as const),
    target: within(HOST_LIMITS.target),
    happened: pageEvent,
  }),
  fc.record({
    event: fc.constant('live' as const),
    target: within(HOST_LIMITS.target),
    news: hostNews,
  }),
  fc.record({
    event: fc.constant('opened' as const),
    target: within(HOST_LIMITS.target),
    by: within(HOST_LIMITS.target),
  }),
  within(HOST_LIMITS.identity).map(identity => ({ event: 'cookies' as const, identity })),
  within(HOST_LIMITS.identity).map(identity => ({ event: 'storage' as const, identity })),
)

const SID: BrowserCookie = {
  name: 'sid',
  value: 'v',
  domain: 'a.test',
  hostOnly: true,
  path: '/',
  secure: false,
  httpOnly: true,
  sameSite: 'lax',
  expires: null,
}

describe('the messages between a backend and its host program', () => {
  it('reads back every answer and event the host can send', () => {
    fc.assert(
      fc.property(message, sent => {
        expect(readHostMessage(wire(sent))).toEqual(sent)
      }),
    )
  })

  it('reads back each answer that carries nothing but its kind', () => {
    for (const to of NOTHING)
      expect(readHostMessage({ ask: 7, reply: { to } })).toEqual({ ask: 7, reply: { to } })
  })

  it('normalizes proxy URLs by separating embedded credentials from proxy rules', () => {
    expect(
      normalizeBrowserProxy({
        server: 'http://us-res%401:s3cr3t%21@gate.proxy.example:7777',
        bypass: ' localhost, 127.0.0.1 ',
      }),
    ).toEqual({
      rules: 'http://gate.proxy.example:7777',
      bypass: 'localhost, 127.0.0.1',
      username: 'us-res@1',
      password: 's3cr3t!',
    })
    expect(normalizeBrowserProxy({ server: 'socks5://127.0.0.1:1080' })).toEqual({
      rules: 'socks5://127.0.0.1:1080',
      bypass: null,
      username: null,
      password: null,
    })
    expect(normalizeBrowserProxy({ server: '   ' })).toBeUndefined()
    expect(normalizeBrowserProxy({ server: 'javascript:alert(1)' })).toBeUndefined()
    expect(normalizeBrowserProxy({ server: 'file:///etc/passwd' })).toBeUndefined()
    expect(
      normalizeBrowserProxy({ server: 'http://gate.proxy.example:7777\r\nX-Inject: 1' }),
    ).toBeUndefined()
  })

  it('keeps normalized proxy fields within limits and free of control characters', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 80 }),
        fc.option(fc.string({ maxLength: 80 }), { nil: null }),
        fc.option(fc.string({ maxLength: 80 }), { nil: null }),
        fc.option(fc.string({ maxLength: 80 }), { nil: null }),
        (server, bypass, username, password) => {
          const normalized = normalizeBrowserProxy({
            server,
            ...(bypass === null ? {} : { bypass }),
            ...(username === null ? {} : { username }),
            ...(password === null ? {} : { password }),
          })
          if (normalized === undefined) return
          expect(normalized.rules).not.toMatch(/[\r\n\0]/u)
          expect(normalized.rules.length).toBeLessThanOrEqual(HOST_LIMITS.proxyRules)
          expect(normalized.rules).not.toContain('@')
          if (normalized.bypass !== null) {
            expect(normalized.bypass).not.toMatch(/[\r\n\0]/u)
            expect(normalized.bypass.length).toBeLessThanOrEqual(HOST_LIMITS.proxyBypass)
          }
          if (normalized.username !== null) {
            expect(normalized.username).not.toMatch(/[\r\n\0]/u)
            expect(normalized.username.length).toBeLessThanOrEqual(HOST_LIMITS.proxyCredential)
          }
          if (normalized.password !== null) {
            expect(normalized.password).not.toMatch(/[\r\n\0]/u)
            expect(normalized.password.length).toBeLessThanOrEqual(HOST_LIMITS.proxyCredential)
          }
        },
      ),
    )
  })

  it.each([
    ['a carriage of control characters in its rules', { server: 'http://gate.example:7777\nX: 1' }],
    [
      'control characters in its bypass',
      { server: 'http://gate.example:7777', bypass: 'a\r\nX: 1' },
    ],
    ['control characters in its user', { server: 'http://gate.example:7777', username: 'u\nX' }],
    ['a zero in its password', { server: 'http://gate.example:7777', password: 'p\0w' }],
  ])('sends the host no proxy with %s', (_name, config) => {
    expect(normalizeBrowserProxy(config)).toBeUndefined()
  })

  it('ends the wait of an ask whose answer cannot be read, and answers nobody without an ask', () => {
    for (const reply of [
      undefined,
      7,
      { to: 'fly' },
      { to: 'open' },
      { to: 'load', outcome: 'soon' },
      { to: 'ask' },
      { to: 'input' },
      { to: 'input', known: 'yes' },
      { to: 'picture', png: 1 },
      { to: 'export' },
      { to: 'export', cookies: ['sid=v'] },
      { to: 'export', cookies: [{ ...SID, sameSite: 'none' }] },
      { to: 'export', cookies: [{ ...SID, path: undefined }] },
      {
        to: 'export',
        cookies: [{ ...SID, name: 'n'.repeat(96), value: 'v'.repeat(HOST_LIMITS.cookieText - 95) }],
      },
      { to: 'export', cookies: Array(HOST_LIMITS.cookies + 1).fill(SID) },
      { to: 'export-storage', origins: [{ origin: 'o', items: [] }] },
      { to: 'export-storage', origins: [{ origin: 'o', items: { k: 1 } }] },
      {
        to: 'export-storage',
        origins: Array(HOST_LIMITS.storageOrigins + 1).fill({ origin: 'o', items: {} }),
      },
      {
        to: 'export-storage',
        origins: [{ origin: 'o', items: { k: 'v'.repeat(HOST_LIMITS.storageText + 1) } }],
      },
    ])
      expect(readHostMessage({ ask: 3, reply })).toEqual({ ask: 3, refused: 'failed' })
    for (const value of [null, 'seat', [1], { reply: { to: 'close' } }, { ask: -1 }, { ask: 1.5 }])
      expect(readHostMessage(value)).toBeUndefined()
  })

  it('hands on whole messages however the stream cuts them, and drops a line that holds none', () => {
    fc.assert(
      fc.property(fc.array(fc.jsonValue(), { maxLength: 6 }), fc.nat(7), (sent, cut) => {
        const heard: unknown[] = []
        const stream = new PassThrough()
        eachMessage(stream, message => heard.push(message))
        const bytes = Buffer.from(sent.map(each => `${JSON.stringify(each)}\nnot json\n`).join(''))
        for (let at = 0; at < bytes.length; at += cut + 1)
          stream.write(bytes.subarray(at, at + cut + 1))
        stream.read()
        expect(heard).toEqual(sent.map(wire))
      }),
    )
  })

  const packed = (target: string, { bytes, ...head }: LivePicture) => {
    const said = Buffer.from(JSON.stringify({ target, ...head }))
    const lengths = Buffer.alloc(8)
    lengths.writeUInt32LE(said.length, 0)
    lengths.writeUInt32LE(bytes.length, 4)
    return Buffer.concat([lengths, said, bytes])
  }
  const picture: fc.Arbitrary<LivePicture> = fc.record({
    number: fc.nat(),
    codec: fc.option(within(20), { nil: null }),
    width: fc.nat(4096),
    height: fc.nat(4096),
    bytes: fc.uint8Array({ maxLength: 40 }),
  })

  it('hands on whole pictures however the stream cuts them', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(picture, { maxLength: 6 }), fc.nat(30), async (sent, cut) => {
        const heard: [string, LivePicture][] = []
        const stream = new PassThrough()
        eachPicture(stream, (target, each) => heard.push([target, each]))
        const bytes = Buffer.concat(sent.map((each, at) => packed(`t${String(at)}`, each)))
        for (let at = 0; at < bytes.length; at += cut + 1)
          stream.write(bytes.subarray(at, at + cut + 1))
        stream.end()
        await finished(stream)
        expect(heard).toEqual(sent.map((each, at) => [`t${String(at)}`, each]))
      }),
    )
  })

  it('skips a picture whose head cannot be read, and lets go of a stream that lost its place', async () => {
    const heard: number[] = []
    const stream = new PassThrough()
    eachPicture(stream, (_target, { number }) => heard.push(number))
    const one: LivePicture = {
      number: 1,
      codec: null,
      width: 1,
      height: 1,
      bytes: new Uint8Array([1]),
    }
    stream.write(packed('t', { ...one, width: -1 }))
    stream.write(packed('t', { ...one, number: 2 }))
    await vi.waitFor(() => expect(heard).toEqual([2]))
    stream.write(Buffer.alloc(8, 0xff))
    await vi.waitFor(() => expect(stream.destroyed).toBe(true))
  })

  it.each([
    ['a name that is not text', { name: 1 }],
    ['a value that is not text', { value: 1 }],
    ['no domain', { domain: undefined }],
    ['a host-only that is not a yes or no', { hostOnly: 'yes' }],
    ['a secure that is not a yes or no', { secure: 'no' }],
    ['an http-only that is not a yes or no', { httpOnly: 0 }],
    ['an expiry that is not a time', { expires: 'soon' }],
    ['an expiry written as text', { expires: '5' }],
    ['an expiry that is a yes or no', { expires: true }],
  ] as const)('refuses an export with a cookie that has %s', (_name, change) => {
    const cookies = [{ ...SID, ...change }]
    expect(readHostMessage({ ask: 1, reply: { to: 'export', cookies } })).toEqual({
      ask: 1,
      refused: 'failed',
    })
  })

  it('reads back a page storage with a key named __proto__', () => {
    const text =
      '{"ask":1,"reply":{"to":"export-storage","origins":[{"origin":"https://a.test","items":{"__proto__":"x","a":"b"}}]}}'
    expect(JSON.stringify(readHostMessage(JSON.parse(text)))).toBe(text)
  })

  it.each([
    ['an unknown event', { event: 'crashed' }],
    ['a ready without a protocol', { event: 'ready' }],
    ['a trip the host cannot report', { event: 'trip', which: 'self-check-failed' }],
    [
      'a page event of an unknown kind',
      { event: 'page', target: 't', happened: { kind: 'printed' } },
    ],
    [
      'a page event without its field',
      { event: 'page', target: 't', happened: { kind: 'navigated' } },
    ],
    [
      'a url past its limit',
      {
        event: 'page',
        target: 't',
        happened: { kind: 'navigated', url: 'u'.repeat(HOST_LIMITS.url + 1) },
      },
    ],
    ['an unknown refusal', { ask: 1, refused: 'busy' }],
    ['a facts reply without its title', { ask: 1, reply: { to: 'facts', url: 'u' } }],
    [
      'an export reply whose cookies are not a list',
      { ask: 1, reply: { to: 'export', cookies: SID } },
    ],
    [
      'a cookie expiring at a negative time',
      { ask: 1, reply: { to: 'export', cookies: [{ ...SID, expires: -1 }] } },
    ],
    ['news of no page', { event: 'live', news: { kind: 'closed' } }],
    ['news of an unknown kind', { event: 'live', target: 't', news: { kind: 'agent' } }],
    [
      'a face that lacks a field',
      { event: 'live', target: 't', news: { kind: 'face', face: { url: 'u' } } },
    ],
    [
      'a question of an unknown kind',
      { event: 'live', target: 't', news: { kind: 'asked', ask: 1, question: { kind: 'camera' } } },
    ],
    [
      'a question without its place',
      {
        event: 'live',
        target: 't',
        news: { kind: 'asked', ask: 1, question: { kind: 'option', options: [], chosen: 0 } },
      },
    ],
    ['a window opened by nobody', { event: 'opened', target: 't' }],
    ['an unknown event carrying an identity', { event: 'crashed', identity: 'i' }],
    [
      'a facts reply whose title is not text',
      { ask: 1, reply: { to: 'facts', url: 'u', title: 1 } },
    ],
    ['a cookies event without an identity', { event: 'cookies' }],
    ['a reply to an unknown command', { ask: 1, reply: { to: 'navigate' } }],
    ['a reply whose command only reads like one', { ask: 1, reply: { to: ['close'] } }],
    ['an open reply without a target', { ask: 1, reply: { to: 'open' } }],
    [
      'a seat reply with a negative count',
      { ask: 1, reply: { to: 'seat', visible: -1, unmuted: 0 } },
    ],
    ['an answer without an ask', { reply: { to: 'close' } }],
    ['a page on its way or not, unsaid', { ask: 1, reply: { to: 'leaving' } }],
    ['a seat reply without the unmuted count', { ask: 1, reply: { to: 'seat', visible: 0 } }],
    ['a page event without a target', { event: 'page', happened: { kind: 'copy-refused' } }],
    [
      'a page-shaped unknown event',
      { event: 'crashed', target: 't', happened: { kind: 'copy-refused' } },
    ],
    ['null', null],
    ['a string', 'ready'],
    ['nothing', undefined],
  ])('takes nothing from a message with %s', (_name, value) => {
    expect(readHostMessage(value)).toEqual(
      value != null && typeof value === 'object' && 'ask' in value
        ? { ask: value.ask, refused: 'failed' }
        : undefined,
    )
  })

  it.each([
    [{ kind: 'navigated', url: 'http://a.test/' }],
    [{ kind: 'window-refused', url: 'http://a.test/popup' }],
    [{ kind: 'download-refused', url: 'http://a.test/file' }],
    [{ kind: 'dialog-closed', message: 'sure?' }],
    [{ kind: 'permission-refused', permission: 'geolocation' }],
    [{ kind: 'copy-refused' }],
    [{ kind: 'chooser-refused' }],
  ])('reads back a page event of each kind: %o', happened => {
    expect(readPageEvent(wire(happened))).toEqual(happened)
  })

  it.each([
    ['an open', { ask: 1, reply: { to: 'open', target: 't1' } }],
    ['a close', { ask: 1, reply: { to: 'close' } }],
    ['a forget', { ask: 1, reply: { to: 'forget' } }],
    ['a seat reading', { ask: 1, reply: { to: 'seat', visible: 0, unmuted: 2 } }],
    ['a page on its way', { ask: 1, reply: { to: 'leaving', leaving: true } }],
    ['an import', { ask: 1, reply: { to: 'import' } }],
    ['a page that arrived', { ask: 1, reply: { to: 'load', outcome: 'arrived' } }],
    ['a page that failed', { ask: 1, reply: { to: 'load', outcome: 'failed' } }],
    ['a page nobody knows of', { ask: 1, reply: { to: 'load', outcome: 'unknown' } }],
    ['an answer of the page', { ask: 1, reply: { to: 'ask', value: { nodes: [1] } } }],
    ['input the page saw', { ask: 1, reply: { to: 'input', known: true } }],
    ['input nobody saw arrive', { ask: 1, reply: { to: 'input', known: false } }],
    ['a picture', { ask: 1, reply: { to: 'picture', png: 'aGk=' } }],
    ['an export of nothing', { ask: 1, reply: { to: 'export', cookies: [] } }],
    [
      'a cookie whose name and value are exactly at their limit, and expires at the start of time',
      {
        ask: 1,
        reply: {
          to: 'export',
          cookies: [
            { ...SID, name: 'n', value: 'v'.repeat(HOST_LIMITS.cookieText - 1), expires: 0 },
          ],
        },
      },
    ],
    [
      'as many cookies as a browser keeps',
      { ask: 1, reply: { to: 'export', cookies: Array(HOST_LIMITS.cookies).fill(SID) } },
    ],
  ])('reads back %s', (_name, sent) => {
    expect(readHostMessage(wire(sent))).toEqual(sent)
  })

  it('does not take a page event kind from the prototype chain, nor one that only reads like a kind', () => {
    expect(readPageEvent({ kind: 'toString' })).toBeUndefined()
    expect(readPageEvent({ kind: ['copy-refused'] })).toBeUndefined()
    expect(readPageEvent(null)).toBeUndefined()
  })

  it('takes a target exactly at its limit and refuses one a character past it', () => {
    const target = 't'.repeat(HOST_LIMITS.target)
    const opened = { ask: 1, reply: { to: 'open', target } }
    expect(readHostMessage(opened)).toEqual(opened)
    const past = { ask: 1, reply: { to: 'open', target: `${target}t` } }
    expect(readHostMessage(past)).toEqual({ ask: 1, refused: 'failed' })
  })

  it('names its data directory with a switch a command line can carry', () => {
    expect(HOST_DATA_SWITCH).toMatch(/^[a-z][a-z-]*[a-z]$/)
  })

  it('reads storage at exactly its key, byte and origin limits, and refuses one key more', () => {
    const keys = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, at) => [`k${at}`, '']))
    const stored = (origins: readonly unknown[]) => ({
      ask: 1,
      reply: { to: 'export-storage', origins },
    })
    for (const origins of [
      [{ origin: 'o', items: keys(HOST_LIMITS.storageKeys) }],
      [{ origin: 'o', items: { k: 'v'.repeat(HOST_LIMITS.storageText - 1) } }],
      Array.from({ length: HOST_LIMITS.storageOrigins }, () => ({ origin: 'o', items: {} })),
    ])
      expect(readHostMessage(stored(origins))).toEqual(stored(origins))
    for (const origin of [
      { origin: 'o', items: keys(HOST_LIMITS.storageKeys + 1) },
      { origin: 'o', items: 'text' },
      { origin: 'o', items: null },
      { items: {} },
      null,
    ])
      expect(readHostMessage(stored([origin]))).toEqual({ ask: 1, refused: 'failed' })
  })

  it('reads an export-storage reply with its origins', () => {
    const sent = {
      ask: 1,
      reply: {
        to: 'export-storage' as const,
        origins: [{ origin: 'https://a.test', items: { theme: 'dark' } }],
      },
    }
    expect(readHostMessage(wire(sent))).toEqual(sent)
  })

  it.each([
    ['no origins', { ask: 1, reply: { to: 'export-storage' } }],
    ['origins that are not a list', { ask: 1, reply: { to: 'export-storage', origins: 'o' } }],
  ])('refuses an export-storage reply with %s', (_name, value) => {
    expect(readHostMessage(value)).toEqual({ ask: 1, refused: 'failed' })
  })
})
