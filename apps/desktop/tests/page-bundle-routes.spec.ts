import { afterEach, describe, expect, it } from 'vitest'
import { identityProtocol } from '@omne-harness/identity-protocol'
import { pageBundlesProtocol } from '@omne-harness/page-bundle-protocol'
import { accessProtocol } from '@omne-harness/public-contract'
import type { CallReport, ReadRetry } from '@omne-harness/sdk/core'
import { parseInstant } from '@omne-harness/utc-instant'
import { createForwarding, type Forwarding } from '../src/forwarding/app.ts'
import { LOGIN_COOKIE } from '../src/forwarding/login-cookie.ts'
import { createForwardingRules } from '../src/forwarding/rules.ts'
import { PROOF_SENTINEL, fakeServer, issued, type Seen } from './support/fake-server.ts'

const ORIGIN = 'http://app.desktop'
const opened: Forwarding[] = []
afterEach(() => {
  for (const forwarding of opened.splice(0)) forwarding.close()
})

const LIMITS = {
  maxBytes: 1 << 22,
  maxDepth: 64,
  maxItems: 10_000,
  maxMembers: 1_000,
  maxStringLength: 1 << 22,
  maxNumberLength: 64,
}
const TIME = '2026-11-29T12:00:00.000Z'
const VERSION = {
  version: '0.2.0',
  digest: 'd',
  note: '侧栏能放到右边',
  publisher: 'p',
  commit: 'c',
}

function written(
  codec: { write(value: never, limits: typeof LIMITS): any },
  value: unknown,
): CallReport {
  const out = codec.write(value as never, LIMITS)
  if (!out.ok) throw new Error('the body does not fit the rule')
  return { kind: 'answered', outcome: 'succeeded', body: out.value }
}

/** Asks again at once, up to five times: the rules' own policy waits between asks. */
const promptly: ReadRetry = {
  delayMs: failures => (failures < 5 ? 0 : null),
  wait: async () => {},
}

async function start() {
  const server = fakeServer()
  const seen: Seen[] = []
  const forwarding = createForwarding({
    rules: createForwardingRules({
      connect: server.connect,
      contracts: [accessProtocol, identityProtocol],
      readRetry: promptly,
    }),
    log: () => undefined,
  })
  opened.push(forwarding)
  server.answer('identity/v1 issue-login', issued)
  const signed = await forwarding.fetch(
    new Request(`${ORIGIN}/bridge/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ loginIdentifier: 'alice', credential: 'pw' }),
    }),
  )
  const cookie = signed.headers
    .getSetCookie()[0]!
    .split(';')[0]!
    .slice(LOGIN_COOKIE.length + 1)
  const get = (path: string, signedIn = true) =>
    forwarding.fetch(
      new Request(`${ORIGIN}${path}`, {
        headers: signedIn ? { cookie: `${LOGIN_COOKIE}=${cookie}` } : {},
      }),
    )
  const record = (name: string, answer: (seen: Seen) => CallReport) =>
    server.answer(name, each => {
      seen.push(each)
      return answer(each)
    })
  return { get, record, seen }
}

describe('the bridge the main process downloads page bundles through', () => {
  it('lists what the server supplies, asked with the login of the request, the time written out', async () => {
    const t = await start()
    const time = parseInstant(TIME)
    if (!time.ok) throw new Error(TIME)
    t.record('page-bundles/v1 list', () =>
      written(pageBundlesProtocol.operations.list.outcomes.succeeded, {
        versions: [{ ...VERSION, time: time.value }],
      }),
    )
    const answer = await t.get('/bridge/page-bundles')
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({ versions: [{ ...VERSION, time: TIME }] })
    expect(t.seen.map(each => each.credentials)).toEqual([{ proof: PROOF_SENTINEL }])
  })

  it('gives a file of a version whole, read in parts', async () => {
    const t = await start()
    const succeeded = pageBundlesProtocol.operations['read-file'].outcomes.succeeded
    const bytes = (text: string) => new TextEncoder().encode(text)
    t.record('page-bundles/v1 read-file', each => {
      const { offset } = each.body as { offset: number }
      return offset === 0
        ? written(succeeded, { part: bytes('<!doctype'), next: 9, bytes: 15, digest: 'x' })
        : written(succeeded, { part: bytes(' html>'), next: null, bytes: 15, digest: 'x' })
    })
    const answer = await t.get('/bridge/page-bundles/0.2.0/index.html')
    expect(answer.status).toBe(200)
    expect(await answer.text()).toBe('<!doctype html>')
    expect(t.seen.map(each => each.body)).toMatchObject([
      { version: '0.2.0', path: 'index.html', offset: 0 },
      { version: '0.2.0', path: 'index.html', offset: 9 },
    ])
  })

  it('answers 401 without a login and asks the server nothing', async () => {
    const t = await start()
    expect((await t.get('/bridge/page-bundles', false)).status).toBe(401)
    expect((await t.get('/bridge/page-bundles/0.2.0/index.html', false)).status).toBe(401)
    expect(t.seen).toEqual([])
  })

  it('a list the server cannot give now is asked for again: the page gets it', async () => {
    const t = await start()
    let asked = 0
    t.record('page-bundles/v1 list', () =>
      (asked += 1) <= 2
        ? { kind: 'not-sent' }
        : written(pageBundlesProtocol.operations.list.outcomes.succeeded, { versions: [] }),
    )
    const answer = await t.get('/bridge/page-bundles')
    expect(answer.status).toBe(200)
    expect(asked).toBe(3)
  })

  it('a part of a file the server cannot give now is asked for again: the page gets the file', async () => {
    const t = await start()
    const succeeded = pageBundlesProtocol.operations['read-file'].outcomes.succeeded
    let asked = 0
    t.record('page-bundles/v1 read-file', () =>
      (asked += 1) <= 2
        ? { kind: 'not-sent' }
        : written(succeeded, {
            part: new TextEncoder().encode('<p>'),
            next: null,
            bytes: 3,
            digest: 'x',
          }),
    )
    const answer = await t.get('/bridge/page-bundles/0.2.0/index.html')
    expect(answer.status).toBe(200)
    expect(await answer.text()).toBe('<p>')
    expect(asked).toBe(3)
  })

  it('a version the server does not have is 404; a server that cannot answer is 503', async () => {
    const t = await start()
    const missing = pageBundlesProtocol.operations['read-file'].outcomes['not-found'].write(
      { reason: 'version' },
      LIMITS,
    )
    if (!missing.ok) throw new Error('the body does not fit the rule')
    t.record('page-bundles/v1 read-file', () => ({
      kind: 'answered',
      outcome: 'not-found',
      body: missing.value,
    }))
    const empty = pageBundlesProtocol.operations['read-file'].outcomes.limited.write({}, LIMITS)
    if (!empty.ok) throw new Error('no empty body')
    t.record('page-bundles/v1 list', () => ({
      kind: 'answered',
      outcome: 'basis-unavailable',
      body: empty.value,
    }))
    expect((await t.get('/bridge/page-bundles/0.9.0/index.html')).status).toBe(404)
    expect((await t.get('/bridge/page-bundles')).status).toBe(503)
  })
})
