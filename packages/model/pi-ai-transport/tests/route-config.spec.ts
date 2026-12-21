import { afterAll, describe, expect, it } from 'vitest'
import { checkConfig } from '../src/config.ts'
import { composeFamilies } from '../src/family-table.ts'
import type { PiRoute } from '../src/index.ts'
import { network } from './support/exchange.ts'
import { LIMITS } from './support/test-family.ts'

const net = network(Buffer.from(''))
afterAll(() => net.close())

const ROUTE: PiRoute = {
  endpoints: { responses: { url: 'https://api.test.invalid/v1/responses', endMarker: null } },
  accounting: { place: 'openai', costUnit: 'USD' },
  auth: { kind: 'bearer', item: 'apiKey' },
}

function checked(route: Partial<PiRoute>) {
  return checkConfig({
    now: () => Date.now(),
    network: net.handle,
    families: composeFamilies([]),
    routes: { openai: { ...ROUTE, ...route } },
    credential: { read: () => undefined },
    limits: LIMITS,
  }).routes.get('openai')
}

const GENERATION_REFUSED = 'a route accounting that states generation must name its header and path'

describe('the clock of a configuration', () => {
  it('is required: a configuration without one is refused, so that no send reads the system clock', () => {
    const config = {
      network: net.handle,
      families: composeFamilies([]),
      routes: { openai: ROUTE },
      credential: { read: () => undefined },
      limits: LIMITS,
    }
    expect(() => checkConfig(config as never)).toThrow('now must be a function')
    expect(checkConfig({ ...config, now: () => 7 }).now()).toBe(7)
  })
})

describe('the accounting of a route', () => {
  it('keeps the place and cost unit, and the header and path of the generation it states, and nothing else', () => {
    expect(checked({})?.accounting).toEqual({ place: 'openai', costUnit: 'USD' })
    const generation = { requestHeader: 'x-generation-id', path: '/api/v1/generation', extra: 1 }
    expect(
      checked({ accounting: { place: 'openrouter', costUnit: 'USD', generation } })?.accounting,
    ).toEqual({
      place: 'openrouter',
      costUnit: 'USD',
      generation: { requestHeader: 'x-generation-id', path: '/api/v1/generation' },
    })
  })

  it.each([
    ['not an object', null],
    ['a text', 'x-generation-id'],
    ['no header', { path: '/api/v1/generation' }],
    ['an empty header', { requestHeader: '', path: '/api/v1/generation' }],
    ['a header that is not text', { requestHeader: 5, path: '/api/v1/generation' }],
    ['no path', { requestHeader: 'x-generation-id' }],
    ['a path that is not text', { requestHeader: 'x-generation-id', path: 5 }],
    [
      'a path that is not absolute',
      { requestHeader: 'x-generation-id', path: 'api/v1/generation' },
    ],
  ])('refuses a generation with %s', (_name, generation) => {
    expect(() =>
      checked({
        accounting: { place: 'openrouter', costUnit: 'USD', generation: generation as never },
      }),
    ).toThrow(new RangeError(GENERATION_REFUSED))
  })

  it('keeps a published price list on https with its query name, and refuses any other', () => {
    const prices = { url: 'https://prices.test/v1/models/pricing', query: 'endpoint_id', extra: 1 }
    expect(checked({ accounting: { place: 'fal', costUnit: 'usd', prices } })?.accounting).toEqual({
      place: 'fal',
      costUnit: 'usd',
      prices: { url: prices.url, query: 'endpoint_id' },
    })
    for (const wrong of [
      { url: 'http://prices.test/', query: 'id' },
      { url: 'https://prices.test/', query: '' },
      { url: 'not a url', query: 'id' },
      'https://prices.test/',
    ])
      expect(() =>
        checked({ accounting: { place: 'fal', costUnit: 'usd', prices: wrong as never } }),
      ).toThrow('a route accounting that states prices must name an https list and query')
  })
})

describe('the endpoint of a route', () => {
  it('refuses a url it cannot parse with the scheme the interface takes', () => {
    expect(() =>
      checked({ endpoints: { responses: { url: 'not a url', endMarker: null } } }),
    ).toThrow(
      new RangeError('each route url must be an https: URL without credentials, query or fragment'),
    )
    expect(() =>
      checked({ endpoints: { 'live-sessions': { url: 'not a url', endMarker: null } } }),
    ).toThrow(
      new RangeError(
        'each live route url must be a wss: URL without credentials, query or fragment',
      ),
    )
  })
})

describe('the whole request limit a deployment gives', () => {
  const config = (maxRequestBytes: number) =>
    checkConfig({
      now: () => Date.now(),
      network: net.handle,
      families: composeFamilies([]),
      routes: { openai: ROUTE },
      credential: { read: () => undefined },
      limits: { ...LIMITS, maxRequestBytes },
    })

  it('is kept when it is a positive integer, and refused when it is no size', () => {
    expect(config(10_485_760).limits.maxRequestBytes).toBe(10_485_760)
    for (const bad of [0, -1, 1.5, Number.NaN])
      expect(() => config(bad)).toThrow(
        new RangeError('limits.maxRequestBytes must be absent or a positive integer'),
      )
  })
})

describe('the download limit of a job product', () => {
  const config = (maxDownloadBytes: number) =>
    checkConfig({
      now: () => Date.now(),
      network: net.handle,
      families: composeFamilies([]),
      routes: { openai: ROUTE },
      credential: { read: () => undefined },
      limits: { ...LIMITS, maxDownloadBytes },
    })

  it('is kept when it is a positive integer, and refused when it is no size', () => {
    expect(config(268_435_456).limits.maxDownloadBytes).toBe(268_435_456)
    for (const bad of [0, -1, 1.5, Number.NaN])
      expect(() => config(bad)).toThrow(
        new RangeError('limits.maxDownloadBytes must be absent or a positive integer'),
      )
  })
})
