import { describe, expect, it } from 'vitest'
import { computerProtocol } from '@omne-harness/computer-protocol'
import { expectRoundTrip, readSample, tenant } from './fixtures/samples.ts'

const { operations, observations } = computerProtocol
const read = operations['read-keep-out']
const CHANGES = {
  'take-window': { window: 'w' },
  'use-window': {
    window: 'w',
    by: 'tab',
    number: 1,
    inputs: [
      { act: 'move', at: { x: 1, y: 2 } },
      { act: 'down', button: 'left', clicks: 1, at: { x: 1, y: 2 }, held: ['Shift'] },
      { act: 'wheel', at: { x: 1, y: 2 }, down: 30 },
      { act: 'key', key: 'Meta+s' },
      { act: 'paste', text: '' },
    ],
  },
  'return-window': { window: 'w', did: 'cannot' },
  'lock-window': { window: 'w' },
  'unlock-window': { window: 'w' },
  'lock-app': { app: 'notes#1' },
  'unlock-app': { app: 'notes#1' },
} as const

describe('computer/v1', () => {
  it('is computer major 1: the list read by login, counted as access', () => {
    expect([computerProtocol.name, computerProtocol.major]).toEqual(['computer', 1])
    expect([read.identity, read.effect, read.limit, read.countsAsAccess]).toEqual([
      'login',
      'read',
      'small',
      true,
    ])
    expect(Object.keys(read.outcomes).sort()).toEqual([
      'basis-unavailable',
      'conflict',
      'denied',
      'protocol-rejected',
      'succeeded',
    ])
  })

  it('reads back what is asked, and nothing it does not name', () => {
    expectRoundTrip(read.body, { tenant })
    for (const wrong of [{}, { tenant: 'nobody' }, { tenant, app: 'Notes' }])
      expect(readSample(read.body, wrong).ok).toBe(false)
  })

  it('tells applications by key and name, whose entries they are not told by, and no title of a window', () => {
    const { succeeded, conflict } = read.outcomes
    expectRoundTrip(succeeded, { apps: [], given: [], denied: [] })
    const lookOnly = [{ key: 'b', name: 'Bank' }]
    expectRoundTrip(succeeded, { apps: [], given: [], denied: [], lookOnly })
    expectRoundTrip(succeeded, {
      apps: [{ key: 'k', name: 'Notes', running: true }],
      given: [
        { key: 'opens:web-addresses', kind: 'web-addresses' },
        { key: 'k', kind: 'app', name: 'N' },
      ],
      denied: [
        { key: 'k', name: 'Notes' },
        { key: 's', name: 'Surf', site: 'https://a.example' },
      ],
    })
    const titled = { key: 'k', name: 'Notes', running: true, title: 'Diary' }
    expect(readSample(succeeded, { apps: [titled], given: [], denied: [] }).ok).toBe(false)
    expectRoundTrip(conflict, { reason: 'another-tenant' })
    expect(readSample(conflict, { reason: 'because' }).ok).toBe(false)
  })

  it('has everything of the windows since revision 3, and each thing done to one is a commit', () => {
    const {
      'list-windows': list,
      'read-window': one,
      'list-ways-off': ways,
      'reopen-way': reopen,
      'read-keep-out': _,
      ...changes
    } = operations
    expect(Object.keys(changes).sort()).toEqual(Object.keys(CHANGES).sort())
    for (const each of [list, one, ways]) expect([each.since, each.effect]).toEqual([3, 'read'])
    for (const each of [reopen, ...Object.values(changes)])
      expect([each.since, each.effect, each.identity]).toEqual([3, 'commit', 'login'])
    const watch = observations['observe-desktop']
    expect(watch.since).toBe(3)
    expectRoundTrip(watch.open, { tenant })
    expectRoundTrip(watch.frame, { kind: 'changed' })
  })

  it('tells which ways are off, and opens one again in an application or everywhere', () => {
    const { 'list-ways-off': list, 'reopen-way': reopen } = operations
    const off = { way: 'native pick', app: { key: 'k', name: 'Numbers' } }
    expectRoundTrip(list.outcomes.succeeded, { ways: [off, { way: 'page click' }] })
    for (const body of [{ way: 'page click' }, { way: 'native pick', app: 'k' }])
      expectRoundTrip(reopen.body, { tenant, ...body })
    expect(readSample(reopen.body, { tenant }).ok).toBe(false)
  })

  it('shows one window: whose it is, what it is called, and pictures as bytes', () => {
    const { open, frame, ends, since } = observations['observe-window']
    expect([since, ends]).toEqual([3, ['closed']])
    expectRoundTrip(open, { tenant, window: 'w', pixels: 800 })
    expect(readSample(open, { tenant, window: 'w', pixels: 0 }).ok).toBe(false)
    expectRoundTrip(frame, { kind: 'held', hold: { holder: 'agent', locked: true } })
    expectRoundTrip(frame, { kind: 'face', title: '', onScreen: false })
    expectRoundTrip(frame, { kind: 'agent', step: 'click', at: { x: 0, y: 10_000 }, end: 'sent' })
    const picture = { kind: 'picture', number: 1, width: 8, height: 6, bytes: 'AQ==' }
    expectRoundTrip(frame, picture)
    expectRoundTrip(frame, { ...picture, codec: 'avc1.42e01f' })
    const past = { left: 0, top: 0, right: 40, bottom: 2_000 }
    expectRoundTrip(frame, { ...picture, past })
    const pressed = { act: 'move', at: { x: 1, y: 2 }, past }
    const batch = { tenant, window: 'w', by: 'tab', number: 1, inputs: [pressed] }
    expectRoundTrip(operations['use-window'].body, batch)
  })

  it.each(Object.entries(CHANGES))('names one thing alone for %s', (name, body) => {
    const { body: rule, outcomes } = operations[name as keyof typeof CHANGES]
    expectRoundTrip(rule, { tenant, ...body })
    for (const wrong of [{ tenant }, { tenant, ...body, app: 'x', window: 'x' }])
      expect(readSample(rule, wrong).ok).toBe(false)
    expectRoundTrip(outcomes.succeeded, {})
    expectRoundTrip(outcomes['not-found'], {})
    expectRoundTrip(outcomes.conflict, { reason: 'another-tenant' })
    const waits = readSample(outcomes.conflict, { reason: 'card-waits' })
    expect(waits.ok).toBe(name === 'return-window')
  })

  it('tells each window with who has it and in which session, and never by its scope', () => {
    const { succeeded } = operations['list-windows'].outcomes
    const window = {
      window: 'notes#1|7',
      app: { run: 'notes#1', name: 'Notes', locked: false },
      title: '',
      session: '0123456789abcdef'.repeat(4),
      busy: true,
      hold: { holder: 'person', locked: true, operating: true, asked: false },
    }
    const agent = { ...window, hold: { holder: 'agent', locked: false } }
    expectRoundTrip(succeeded, { locked: false, windows: [window, agent], unplaced: 2 })
    const wrong = { ...window, scope: 's' }
    expect(readSample(succeeded, { locked: false, windows: [wrong], unplaced: 0 }).ok).toBe(false)
  })
})
