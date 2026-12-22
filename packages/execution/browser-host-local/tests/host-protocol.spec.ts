import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { BrowserCookie } from '@omne-harness/browser'
import {
  HOST_DATA_SWITCH,
  HOST_LIMITS,
  clip,
  readHostAsk,
  readHostMessage,
  readHostRequest,
  readPageEvent,
  type HostCommand,
  type HostMessage,
  type HostPageEvent,
  type HostProxy,
  type HostRequest,
} from '../src/host-protocol.ts'
import { normalizeBrowserProxy } from '../src/proxy.ts'

const within = (limit: number) => fc.string({ maxLength: limit })
const ask = fc.nat()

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

const hostProxy: fc.Arbitrary<HostProxy> = fc.record({
  rules: fc
    .string({ minLength: 1, maxLength: HOST_LIMITS.proxyRules })
    .filter(s => s.trim() !== ''),
  bypass: fc.option(within(HOST_LIMITS.proxyBypass), { nil: null }),
  username: fc.option(within(HOST_LIMITS.proxyCredential), { nil: null }),
  password: fc.option(within(HOST_LIMITS.proxyCredential), { nil: null }),
})

const storageOrigin = fc.record({
  origin: within(HOST_LIMITS.url),
  items: fc.dictionary(within(16), within(32), { maxKeys: 4 }),
})
const storageOrigins = fc.array(storageOrigin, { maxLength: 3 })

const command: fc.Arbitrary<HostCommand> = fc.oneof(
  within(HOST_LIMITS.identity).map(identity => ({ do: 'open' as const, identity })),
  within(HOST_LIMITS.target).map(target => ({ do: 'close' as const, target })),
  within(HOST_LIMITS.identity).map(identity => ({ do: 'forget' as const, identity })),
  fc.constant({ do: 'seat' as const }),
  within(HOST_LIMITS.target).map(target => ({ do: 'show' as const, target })),
  within(HOST_LIMITS.target).map(target => ({ do: 'hide' as const, target })),
  within(HOST_LIMITS.identity).map(identity => ({ do: 'export' as const, identity })),
  fc.record({
    do: fc.constant('import' as const),
    identity: within(HOST_LIMITS.identity),
    cookies,
  }),
  within(HOST_LIMITS.identity).map(identity => ({ do: 'export-storage' as const, identity })),
  fc.record({
    do: fc.constant('import-storage' as const),
    identity: within(HOST_LIMITS.identity),
    origins: storageOrigins,
  }),
  fc.option(hostProxy, { nil: null }).map(proxy => ({ do: 'proxy' as const, proxy })),
)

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

const message: fc.Arbitrary<HostMessage> = fc.oneof(
  fc.record({
    ask,
    refused: fc.constantFrom('not-ready' as const, 'exiting' as const, 'failed' as const),
  }),
  fc.record({
    ask,
    reply: fc.oneof(
      within(HOST_LIMITS.target).map(target => ({ to: 'open' as const, target })),
      fc.constant({ to: 'close' as const }),
      fc.constant({ to: 'forget' as const }),
      fc.record({
        to: fc.constant('seat' as const),
        visible: fc.nat(),
        unmuted: fc.nat(),
      }),
      fc.boolean().map(shown => ({ to: 'show' as const, shown })),
      fc.constant({ to: 'hide' as const }),
      cookies.map(cookies => ({ to: 'export' as const, cookies })),
      fc.constant({ to: 'import' as const }),
      storageOrigins.map(origins => ({ to: 'export-storage' as const, origins })),
      fc.constant({ to: 'import-storage' as const }),
      fc.constant({ to: 'proxy' as const }),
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
  within(HOST_LIMITS.target).map(target => ({ event: 'window' as const, target })),
  within(HOST_LIMITS.identity).map(identity => ({ event: 'cookies' as const, identity })),
  within(HOST_LIMITS.identity).map(identity => ({ event: 'storage' as const, identity })),
)

const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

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
  it('reads back every request it can send', () => {
    fc.assert(
      fc.property(fc.record({ ask, command }), (request: HostRequest) => {
        expect(readHostRequest(wire(request))).toEqual(request)
      }),
    )
  })

  it('reads back every answer and event the host can send', () => {
    fc.assert(
      fc.property(message, sent => {
        expect(readHostMessage(wire(sent))).toEqual(sent)
      }),
    )
  })

  it('reads back each answer that carries nothing but its kind', () => {
    const kinds = ['close', 'forget', 'hide', 'import', 'import-storage', 'proxy'] as const
    for (const to of kinds)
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

  it('reads the ask of a request even when its command cannot be read, and nothing else', () => {
    expect(readHostAsk({ ask: 5, command: { do: 'fly' } })).toBe(5)
    expect(readHostAsk({ ask: 5 })).toBe(5)
    expect(readHostAsk({ ask: -1, command: { do: 'seat' } })).toBeUndefined()
    expect(readHostAsk({ command: { do: 'seat' } })).toBeUndefined()
    expect(readHostAsk('seat')).toBeUndefined()
  })

  it('refuses a proxy whose rules are null or not text, and keeps one without bypass', () => {
    for (const rules of [null, 7])
      expect(
        readHostRequest({
          ask: 1,
          command: { do: 'proxy', proxy: { rules, bypass: null, username: null, password: null } },
        }),
      ).toBeUndefined()
    expect(
      readHostRequest({
        ask: 1,
        command: {
          do: 'proxy',
          proxy: {
            rules: 'http://gate.proxy.example:7777',
            bypass: null,
            username: null,
            password: null,
          },
        },
      }),
    ).toEqual({
      ask: 1,
      command: {
        do: 'proxy',
        proxy: {
          rules: 'http://gate.proxy.example:7777',
          bypass: null,
          username: null,
          password: null,
        },
      },
    })
  })

  it.each([
    ['no command', { ask: 1 }],
    ['a negative ask', { ask: -1, command: { do: 'seat' } }],
    ['a fractional ask', { ask: 1.5, command: { do: 'seat' } }],
    ['an unknown command', { ask: 1, command: { do: 'navigate', url: 'http://a.test' } }],
    ['an unknown command with a target', { ask: 1, command: { do: 'navigate', target: 't' } }],
    [
      'a proxy whose rules carry a control character',
      {
        ask: 1,
        command: {
          do: 'proxy',
          proxy: {
            rules: 'http://gate.proxy.example:7777\nX-Inject: 1',
            bypass: null,
            username: null,
            password: null,
          },
        },
      },
    ],
    [
      'a proxy whose bypass carries a control character',
      {
        ask: 1,
        command: {
          do: 'proxy',
          proxy: {
            rules: 'http://gate.proxy.example:7777',
            bypass: 'localhost\r\nX-Inject: 1',
            username: null,
            password: null,
          },
        },
      },
    ],
    [
      'a proxy whose username carries a control character',
      {
        ask: 1,
        command: {
          do: 'proxy',
          proxy: {
            rules: 'http://gate.proxy.example:7777',
            bypass: null,
            username: 'user\nX-Inject: 1',
            password: null,
          },
        },
      },
    ],
    [
      'a proxy whose password carries a control character',
      {
        ask: 1,
        command: {
          do: 'proxy',
          proxy: {
            rules: 'http://gate.proxy.example:7777',
            bypass: null,
            username: null,
            password: 'pass\0word',
          },
        },
      },
    ],
    ['an open without an identity', { ask: 1, command: { do: 'open' } }],
    ['a close without a target', { ask: 1, command: { do: 'close' } }],
    [
      'an identity past its limit',
      { ask: 1, command: { do: 'open', identity: 'i'.repeat(HOST_LIMITS.identity + 1) } },
    ],
    [
      'a target past its limit',
      { ask: 1, command: { do: 'close', target: 't'.repeat(HOST_LIMITS.target + 1) } },
    ],
    ['a show without a target', { ask: 1, command: { do: 'show' } }],
    ['an export without an identity', { ask: 1, command: { do: 'export' } }],
    ['an import without cookies', { ask: 1, command: { do: 'import', identity: 'i' } }],
    ['an export-storage without an identity', { ask: 1, command: { do: 'export-storage' } }],
    [
      'an import-storage without origins',
      { ask: 1, command: { do: 'import-storage', identity: 'i' } },
    ],
    [
      'an import-storage with items that are not a record',
      {
        ask: 1,
        command: { do: 'import-storage', identity: 'i', origins: [{ origin: 'o', items: [] }] },
      },
    ],
    [
      'an import-storage with a value that is not text',
      {
        ask: 1,
        command: {
          do: 'import-storage',
          identity: 'i',
          origins: [{ origin: 'o', items: { k: 1 } }],
        },
      },
    ],
    [
      'an import-storage with more origins than kept',
      {
        ask: 1,
        command: {
          do: 'import-storage',
          identity: 'i',
          origins: Array(HOST_LIMITS.storageOrigins + 1).fill({ origin: 'o', items: {} }),
        },
      },
    ],
    [
      'an import-storage with storage past its byte limit',
      {
        ask: 1,
        command: {
          do: 'import-storage',
          identity: 'i',
          origins: [{ origin: 'o', items: { k: 'v'.repeat(HOST_LIMITS.storageText + 1) } }],
        },
      },
    ],
    [
      'an import with a cookie missing a field',
      { ask: 1, command: { do: 'import', identity: 'i', cookies: [{ ...SID, path: undefined }] } },
    ],
    [
      'an import with a cookie of an unknown same-site',
      { ask: 1, command: { do: 'import', identity: 'i', cookies: [{ ...SID, sameSite: 'none' }] } },
    ],
    [
      'an import whose name and value are past their limit together',
      {
        ask: 1,
        command: {
          do: 'import',
          identity: 'i',
          cookies: [
            { ...SID, name: 'n'.repeat(96), value: 'v'.repeat(HOST_LIMITS.cookieText - 95) },
          ],
        },
      },
    ],
    [
      'an import of more cookies than a browser keeps',
      {
        ask: 1,
        command: { do: 'import', identity: 'i', cookies: Array(HOST_LIMITS.cookies + 1).fill(SID) },
      },
    ],
    ['an import without an identity', { ask: 1, command: { do: 'import', cookies: [SID] } }],
    [
      'an unknown command shaped like an import',
      { ask: 1, command: { do: 'smuggle', identity: 'i', cookies: [SID] } },
    ],
    [
      'an import with a cookie that is not a record',
      { ask: 1, command: { do: 'import', identity: 'i', cookies: ['sid=v'] } },
    ],
    ['an array', [1, { do: 'seat' }]],
    ['a string', 'seat'],
    ['null', null],
  ])('refuses a request with %s', (_name, value) => {
    expect(readHostRequest(value)).toBeUndefined()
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
  ] as const)('refuses an import with a cookie that has %s', (_name, change) => {
    const cookies = [{ ...SID, ...change }]
    expect(
      readHostRequest({ ask: 1, command: { do: 'import', identity: 'i', cookies } }),
    ).toBeUndefined()
  })

  it.each([
    ['an unknown event', { event: 'crashed' }],
    ['a ready without a protocol', { event: 'ready' }],
    ['a trip the host cannot report', { event: 'trip', which: 'pasteboard-changed' }],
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
    ['a show reply without its answer', { ask: 1, reply: { to: 'show' } }],
    [
      'an export reply whose cookies are not a list',
      { ask: 1, reply: { to: 'export', cookies: SID } },
    ],
    [
      'a cookie expiring at a negative time',
      { ask: 1, reply: { to: 'export', cookies: [{ ...SID, expires: -1 }] } },
    ],
    ['a window event without a target', { event: 'window' }],
    ['an unknown event carrying an identity', { event: 'crashed', identity: 'i' }],
    [
      'a show reply whose answer is not a yes or no',
      { ask: 1, reply: { to: 'show', shown: 'yes' } },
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
    ['a seat reply without the unmuted count', { ask: 1, reply: { to: 'seat', visible: 0 } }],
    ['a page event without a target', { event: 'page', happened: { kind: 'copy-refused' } }],
    [
      'a page-shaped unknown event',
      { event: 'crashed', target: 't', happened: { kind: 'copy-refused' } },
    ],
    ['null', null],
    ['a string', 'ready'],
    ['nothing', undefined],
  ])('refuses a message with %s', (_name, value) => {
    expect(readHostMessage(value)).toBeUndefined()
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
    ['a hide', { ask: 1, reply: { to: 'hide' } }],
    ['a show that shows', { ask: 1, reply: { to: 'show', shown: true } }],
    ['a show that does not', { ask: 1, reply: { to: 'show', shown: false } }],
    ['an import', { ask: 1, reply: { to: 'import' } }],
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

  it('takes a text exactly at its limit and refuses one a character past it', () => {
    const at = 'i'.repeat(HOST_LIMITS.identity)
    expect(readHostRequest({ ask: 1, command: { do: 'open', identity: at } })).toEqual({
      ask: 1,
      command: { do: 'open', identity: at },
    })
    expect(readHostRequest({ ask: 1, command: { do: 'open', identity: `${at}i` } })).toBeUndefined()
  })

  it('names its data directory with a switch a command line can carry', () => {
    expect(HOST_DATA_SWITCH).toMatch(/^[a-z][a-z-]*[a-z]$/)
  })

  it('cuts a page text to what a message may carry and leaves a short one whole', () => {
    expect(clip('a'.repeat(10), 4)).toBe('aaaa')
    expect(clip('abc', 4)).toBe('abc')
  })

  it('reads storage at exactly its key, byte and origin limits', () => {
    const itemsAtKeys = Object.fromEntries(
      Array.from({ length: HOST_LIMITS.storageKeys }, (_, at) => [`k${at}`, '']),
    )
    const atKeys = {
      ask: 1,
      command: {
        do: 'import-storage' as const,
        identity: 'i',
        origins: [{ origin: 'o', items: itemsAtKeys }],
      },
    }
    expect(readHostRequest(atKeys)).toEqual(atKeys)

    const atBytes = {
      ask: 1,
      command: {
        do: 'import-storage' as const,
        identity: 'i',
        origins: [{ origin: 'o', items: { k: 'v'.repeat(HOST_LIMITS.storageText - 1) } }],
      },
    }
    expect(readHostRequest(atBytes)).toEqual(atBytes)

    const atOrigins = {
      ask: 1,
      command: {
        do: 'import-storage' as const,
        identity: 'i',
        origins: Array.from({ length: HOST_LIMITS.storageOrigins }, () => ({
          origin: 'o',
          items: {},
        })),
      },
    }
    expect(readHostRequest(atOrigins)).toEqual(atOrigins)
  })

  it('refuses import-storage past its key limit', () => {
    const items = Object.fromEntries(
      Array.from({ length: HOST_LIMITS.storageKeys + 1 }, (_, at) => [`k${at}`, '']),
    )
    expect(
      readHostRequest({
        ask: 1,
        command: { do: 'import-storage', identity: 'i', origins: [{ origin: 'o', items }] },
      }),
    ).toBeUndefined()
  })

  it.each([
    ['items that are text', 'text'],
    ['items that are null', null],
  ])('refuses import-storage whose %s', (_name, items) => {
    expect(
      readHostRequest({
        ask: 1,
        command: { do: 'import-storage', identity: 'i', origins: [{ origin: 'o', items }] },
      }),
    ).toBeUndefined()
  })

  it('refuses import-storage whose origin entry is not a record', () => {
    expect(
      readHostRequest({
        ask: 1,
        command: { do: 'import-storage', identity: 'i', origins: [null] },
      }),
    ).toBeUndefined()
  })

  it('refuses import-storage whose origin is missing while its items are valid', () => {
    expect(
      readHostRequest({
        ask: 1,
        command: { do: 'import-storage', identity: 'i', origins: [{ items: {} }] },
      }),
    ).toBeUndefined()
  })

  it('refuses import-storage without an identity while its origins are valid', () => {
    expect(
      readHostRequest({ ask: 1, command: { do: 'import-storage', origins: [] } }),
    ).toBeUndefined()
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
    expect(readHostMessage(value)).toBeUndefined()
  })
})
