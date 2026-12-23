import { describe, expect, it } from 'vitest'
import { browserProtocol } from '@omne-harness/browser-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = browserProtocol
const session = 'a'.repeat(64)
const at = { x: 5000, y: 10_000 }
const place = { x: 1, y: 2, width: 30, height: 4 }
const page = { tenant, tab: 'a1b2.3.4' }
const BODIES: Record<keyof typeof operations, Record<string, unknown>> = {
  'list-tabs': { tenant, session },
  'read-tab': page,
  'open-tab': { tenant, session, url: 'https://site.test/' },
  'close-tab': page,
  'take-tab': page,
  'lock-tab': page,
  'unlock-tab': page,
  'return-tab': { ...page, did: 'done' },
  'use-tab': { ...page, by: 'panel-1', number: 1, inputs: [{ act: 'move', at }] },
  'hand-file': { ...page, ask: 1, file: 0, name: 'a.txt', part: 0, bytes: 'aGk=' },
  'answer-tab': { ...page, ask: 1, answer: { text: 'yes' } },
  'list-remembered': { tenant },
  'list-sites': { tenant },
  'replace-remembered': { tenant, site: 'https://site.test', name: 'password', value: 'new one' },
  'delete-remembered': { tenant, site: 'https://site.test', name: 'password' },
  'clear-identity': { tenant },
}
const READS = ['list-remembered', 'list-sites', 'list-tabs', 'read-tab']
const LARGE = ['use-tab', 'hand-file', 'answer-tab']
const FIXED_READ = ['basis-unavailable', 'denied', 'protocol-rejected']
const FIXED_COMMIT = [...FIXED_READ, 'unknown']
const agentHold = { holder: 'agent', locked: false }
const personHold = { holder: 'person', locked: true, operating: true, why: 'card' }
const tab = { tab: 'a1b2.3.4', url: 'http://site.test/form', title: 'Form', session, busy: true }

describe('browser/v2', () => {
  it('is browser major 2: every operation by login and counted as access, what is typed never echoed, and two observations', () => {
    expect([browserProtocol.name, browserProtocol.major]).toEqual(['browser', 2])
    expect(Object.keys(operations).sort()).toEqual(Object.keys(BODIES).sort())
    expect(Object.keys(observations)).toEqual(['observe-browser', 'observe-tab'])
    for (const [name, operation] of Object.entries(operations))
      expect([
        name,
        operation.identity,
        operation.effect,
        operation.limit,
        operation.countsAsAccess,
        'carriesCredential' in operation,
      ]).toEqual([
        name,
        'login',
        READS.includes(name) ? 'read' : 'commit',
        LARGE.includes(name) ? 'input' : 'small',
        true,
        LARGE.includes(name) || name === 'replace-remembered',
      ])
  })

  it('answers each operation with the outcomes it names, and the fixed refusals', () => {
    const turned = ['succeeded', 'not-found']
    const named: Record<keyof typeof operations, string[]> = {
      'list-tabs': ['succeeded'],
      'read-tab': turned,
      'open-tab': ['succeeded', 'conflict', 'invalid'],
      'close-tab': turned,
      'take-tab': turned,
      'lock-tab': turned,
      'unlock-tab': turned,
      'return-tab': [...turned, 'conflict'],
      'use-tab': [...turned, 'conflict', 'invalid'],
      'hand-file': [...turned, 'conflict'],
      'answer-tab': [...turned, 'conflict'],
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
        [...named[name as keyof typeof operations], ...fixed].sort(),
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
    expect(readSample(operations['take-tab'].body, { tenant, tab: '' }).ok).toBe(false)
    expect(readSample(operations['list-tabs'].body, { tenant }).ok).toBe(false)
  })
})

describe('list-tabs', () => {
  it('gives each tab with the session that opened it and whose hands it is in, and no token of a card', () => {
    const answer = operations['list-tabs'].outcomes.succeeded
    expectRoundTrip(answer, { tabs: [], unplaced: 0 })
    expectRoundTrip(answer, {
      tabs: [
        { ...tab, hold: agentHold },
        { ...tab, hold: personHold },
      ],
      unplaced: 2,
    })
    for (const hold of [
      { ...agentHold, operating: true },
      { ...personHold, token: 't1' },
      { holder: 'person', locked: false },
      { ...agentHold, holder: 'nobody' },
    ])
      expect(readSample(answer, { tabs: [{ ...tab, hold }], unplaced: 0 }).ok).toBe(false)
  })
})

describe('the person on one tab', () => {
  it('hears whether the agent was told, and why a tab was not given back or used', () => {
    for (const name of ['take-tab', 'lock-tab', 'close-tab', 'return-tab'] as const) {
      for (const agent of ['told', 'not-needed', 'not-told'])
        expectRoundTrip(operations[name].outcomes.succeeded, { agent })
      expect(readSample(operations[name].outcomes.succeeded, {}).ok).toBe(false)
    }
    expectRoundTrip(operations['return-tab'].outcomes.conflict, { reason: 'card-waits' })
    expectRoundTrip(operations['use-tab'].outcomes.conflict, { reason: 'not-operating' })
    for (const reason of ['not-operating', 'not-in-order', 'too-large'])
      expectRoundTrip(operations['hand-file'].outcomes.conflict, { reason })
    for (const reason of ['no-room', 'session-ended'])
      expectRoundTrip(operations['open-tab'].outcomes.conflict, { reason })
  })

  it('sends every kind of input, with points in ten-thousandths of the view', () => {
    const { body } = operations['use-tab']
    const inputs = [
      { act: 'move', at, held: ['Shift', 'Meta'] },
      { act: 'down', at, button: 'left', clicks: 2 },
      { act: 'up', at, button: 'right', clicks: 1 },
      { act: 'wheel', at, down: 120, left: 3 },
      { act: 'key', key: 'Meta+a' },
      { act: 'text', text: '你好' },
      { act: 'compose', text: '' },
      { act: 'paste', text: 'x' },
      { act: 'visit', url: 'https://site.test/' },
      { act: 'back' },
      { act: 'stop' },
    ]
    expectRoundTrip(body, { ...page, by: 'p', number: 9, inputs })
    for (const wrong of [
      [],
      Array.from({ length: 65 }, () => ({ act: 'back' })),
      [{ act: 'move', at: { x: 0.5, y: 1 } }],
      [{ act: 'down', at, button: 'middle', clicks: 1 }],
      [{ act: 'close' }],
    ])
      expect(readSample(body, { ...page, by: 'p', number: 1, inputs: wrong }).ok).toBe(false)
  })
})

describe('observe-tab', () => {
  it('opens on a tab and the room it is watched in, and frames each thing there is to see', () => {
    const { open, frame, ends } = observations['observe-tab']
    expect(ends).toContain('closed')
    expectRoundTrip(open, { ...page, width: 900, height: 600, pixels: 1800 })
    const face = {
      kind: 'face',
      url: 'https://site.test/',
      title: '',
      loading: true,
      back: false,
      forward: false,
      width: 900,
      height: 600,
    }
    const asked = (question: object) => ({ kind: 'asked', ask: 1, question })
    const picture = { kind: 'picture', number: 1, width: 2, height: 2, bytes: 'AAAAAQ==' }
    for (const sight of [
      { kind: 'held', hold: personHold },
      face,
      { kind: 'agent', at, pressed: true },
      { kind: 'cursor', cursor: 'text' },
      { kind: 'caret', place },
      { kind: 'caret' },
      asked({ kind: 'confirm', message: 'sure?', given: '' }),
      asked({ kind: 'leave' }),
      asked({ kind: 'option', place, options: [{ label: 'A', disabled: false }], chosen: 0 }),
      asked({ kind: 'value', place, type: 'date', value: '', min: '', max: '', step: '' }),
      asked({ kind: 'menu', place, text: '', edits: false, link: 'https://site.test/a' }),
      asked({ kind: 'files', several: true, directories: false }),
      asked({ kind: 'download', name: 'a.bin', bytes: 0, url: 'https://site.test/a' }),
      { kind: 'settled', ask: 1 },
      { kind: 'copied', text: 'x' },
      { kind: 'saved', name: 'a.bin', whole: true },
      { kind: 'failed', why: 'offline' },
      { ...picture, codec: 'avc1.640028' },
      picture,
    ])
      expectRoundTrip(frame, sight)
    expect(readSample(frame, { kind: 'saved', path: '/Users/x/a.bin', whole: true }).ok).toBe(false)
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
