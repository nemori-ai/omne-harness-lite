import { describe, expect, it } from 'vitest'
import { browserProtocol } from '@omne-harness/browser-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = browserProtocol
const session = 'a'.repeat(64)
const BODIES: Record<keyof typeof operations, Record<string, unknown>> = {
  'list-tabs': { tenant, session },
  'show-tab': { tenant, tab: 'a1b2.3.4' },
  'hide-tab': { tenant, tab: 'a1b2.3.4' },
  'return-tab': { tenant, tab: 'a1b2.3.4' },
  'read-tab-picture': { tenant, tab: 'a1b2.3.4' },
  'list-remembered': { tenant },
  'list-sites': { tenant },
  'replace-remembered': { tenant, site: 'https://site.test', name: 'password', value: 'new one' },
  'delete-remembered': { tenant, site: 'https://site.test', name: 'password' },
  'clear-identity': { tenant },
}
const READS = ['list-remembered', 'list-sites', 'list-tabs', 'read-tab-picture']
const COMMITS = [
  'clear-identity',
  'delete-remembered',
  'hide-tab',
  'replace-remembered',
  'return-tab',
  'show-tab',
]
const FIXED_READ = ['basis-unavailable', 'denied', 'protocol-rejected']
const FIXED_COMMIT = [...FIXED_READ, 'unknown']
const agentTab = { tab: 'a1b2.3.4', url: 'http://site.test/form', title: 'Form', holder: 'agent' }
const personTab = {
  tab: 'a1b2.3.5',
  url: '',
  title: '',
  holder: 'person',
  window: 'shown',
  why: 'card',
}

describe('browser/v1', () => {
  it('is browser major 1: four reads, six commits, all by login and counted as access, and one observation', () => {
    expect([browserProtocol.name, browserProtocol.major]).toEqual(['browser', 1])
    expect(Object.keys(operations).sort()).toEqual([...READS, ...COMMITS].sort())
    expect(Object.keys(observations)).toEqual(['observe-browser'])
    for (const [name, operation] of Object.entries(operations))
      expect([
        name,
        operation.identity,
        operation.effect,
        operation.limit,
        operation.countsAsAccess,
      ]).toEqual([name, 'login', READS.includes(name) ? 'read' : 'commit', 'small', true])
  })

  it('answers each operation with the outcomes it names, and the fixed refusals', () => {
    const named: Record<string, string[]> = {
      'list-tabs': ['succeeded'],
      'read-tab-picture': ['succeeded', 'not-found'],
      'show-tab': ['succeeded', 'not-found', 'conflict'],
      'hide-tab': ['succeeded', 'not-found'],
      'return-tab': ['succeeded', 'not-found', 'conflict'],
      'list-remembered': ['succeeded'],
      'list-sites': ['succeeded'],
      'replace-remembered': ['succeeded', 'not-found', 'not-committed', 'invalid'],
      'delete-remembered': ['succeeded', 'not-found', 'not-committed', 'invalid'],
      'clear-identity': ['succeeded'],
    }
    for (const [name, operation] of Object.entries(operations)) {
      const fixed = READS.includes(name) ? FIXED_READ : FIXED_COMMIT
      expect([name, Object.keys(operation.outcomes).sort()]).toEqual([
        name,
        [...(named[name] ?? []), ...fixed].sort(),
      ])
    }
  })

  it('reads back each body, and not one with a field it does not name', () => {
    for (const [name, sample] of Object.entries(BODIES)) {
      const codec = operations[name as keyof typeof operations].body
      expectRoundTrip(codec, sample)
      expect([name, readSample(codec, { ...sample, scope: 's' }).ok]).toEqual([name, false])
      expect([name, readSample(codec, { ...sample, tenant: 'nobody' }).ok]).toEqual([name, false])
    }
    expect(readSample(operations['show-tab'].body, { tenant, tab: '' }).ok).toBe(false)
    expect(readSample(operations['list-tabs'].body, { tenant }).ok).toBe(false)
  })
})

describe('list-tabs', () => {
  it('gives the tabs of the session, each with who holds it, and why and its window only for the person', () => {
    const answer = operations['list-tabs'].outcomes.succeeded
    expectRoundTrip(answer, { tabs: [] })
    expectRoundTrip(answer, { tabs: [agentTab, personTab] })
    expectRoundTrip(answer, { tabs: [{ ...personTab, window: 'hidden', why: 'person' }] })
    for (const wrong of [
      { ...agentTab, window: 'shown' },
      { ...personTab, why: undefined },
      { ...personTab, token: 't1' },
      { ...personTab, holder: 'nobody' },
    ])
      expect(readSample(answer, { tabs: [wrong] }).ok).toBe(false)
  })
})

describe('the person on one tab', () => {
  it('is told why a window was not shown, and why a tab was not given back', () => {
    for (const reason of ['not-present', 'failed'])
      expectRoundTrip(operations['show-tab'].outcomes.conflict, { reason })
    expectRoundTrip(operations['return-tab'].outcomes.conflict, { reason: 'card-waits' })
    expect(readSample(operations['show-tab'].outcomes.conflict, { reason: 'card-waits' }).ok).toBe(
      false,
    )
    expect(readSample(operations['return-tab'].outcomes.conflict, { reason: 'failed' }).ok).toBe(
      false,
    )
    for (const name of ['show-tab', 'hide-tab', 'return-tab'] as const) {
      const outcomes = operations[name].outcomes
      expectRoundTrip(outcomes.succeeded, {})
      expectRoundTrip(outcomes['not-found'], {})
    }
  })

  it('gets the picture as its bytes, size and the time it was taken, with the tab it is of', () => {
    const answer = operations['read-tab-picture'].outcomes.succeeded
    const picture = { bytes: 'iVBORw0=', width: 1280, height: 800, takenAt: '2026-12-18T00:00:00Z' }
    expectRoundTrip(answer, { tab: agentTab, picture })
    expectRoundTrip(answer, { tab: personTab, picture })
    expect(readSample(answer, { picture }).ok).toBe(false)
    for (const wrong of [
      { ...picture, width: 0 },
      { ...picture, bytes: 'not base64!' },
      { ...picture, mediaType: 'image/png' },
    ])
      expect(readSample(answer, { tab: agentTab, picture: wrong }).ok).toBe(false)
  })
})

describe('observe-browser', () => {
  it('opens on the tenant alone, so it is answered where the browser is, and frames only that something changed', () => {
    const observation = observations['observe-browser']
    expect(observation.identity).toBe('login')
    expectRoundTrip(observation.open, { tenant })
    expect(readSample(observation.open, { tenant, session }).ok).toBe(false)
    expectRoundTrip(observation.frame, { kind: 'changed' })
    expect(readSample(observation.frame, { kind: 'changed', tab: 'a1b2.3.4' }).ok).toBe(false)
  })
})

describe('the sites the shared login state is kept for', () => {
  it('are named with how each came to have one, and carry no value of it', () => {
    const listed = operations['list-sites'].outcomes.succeeded
    expectRoundTrip(listed, {
      sites: [
        { site: 'ads.test', how: 'other' },
        { site: 'news.test', how: 'opened' },
        { site: 'x.test', how: 'used', usedAt: '2026-12-18T00:00:00.000Z' },
      ],
    })
    for (const wrong of [
      { site: 'x.test' },
      { site: 'x.test', how: 'signed-in' },
      { site: 'x.test', how: 'used', cookies: [] },
    ])
      expect(readSample(listed, { sites: [wrong] }).ok).toBe(false)
  })
})

describe('what the browser remembers for the tenant', () => {
  it('lists each site and field name with when it was remembered, and never a value', () => {
    const listed = operations['list-remembered'].outcomes.succeeded
    expectRoundTrip(listed, {
      entries: [
        { site: 'https://site.test', name: 'password', rememberedAt: '2026-12-18T00:00:00.000Z' },
        { site: 'https://site.test', name: 'user' },
      ],
    })
    expect(
      readSample(listed, { entries: [{ site: 'https://site.test', name: 'password', value: 'x' }] })
        .ok,
    ).toBe(false)
  })
})
