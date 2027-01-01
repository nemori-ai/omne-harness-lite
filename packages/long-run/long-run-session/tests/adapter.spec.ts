import { describe, expect, it } from 'vitest'
import {
  beginningOf,
  CITED_PAGE_LIMIT,
  createLineCalls,
  createLineHistory,
  createLineSessions,
  LONG_RUN_SOURCES,
  longRunInputSources,
} from '../src/index.ts'
import { LINE, lineWorld, TENANT } from './world.ts'

const changedIn = (text: string) =>
  text.startsWith('changed: ') ? text.slice('changed: '.length).split(', ') : null
const place = (entry: string) => `${LINE}#${entry}`

describe('what a line shows to its book', () => {
  it('is each word of the person, each file others changed, and each file the agent wrote, in order', async () => {
    const world = lineWorld()
    const history = createLineHistory(world.reads, changedIn)
    world.says('录台账')
    world.calls('c1', 'Files', { command: 'read', path: '名录.csv' })
    world.calls('c2', 'Files', { command: 'write', path: '台账.csv', text: 'x' })
    world.reminds('changed: 名录.csv, 别名.csv')
    world.reminds('something else')
    world.reminds('changed: 画面.csv', { visibility: { toHuman: true, toModel: false } })
    const read = await history.since(TENANT, LINE, null, true)
    expect(read).toEqual({
      kind: 'read',
      value: {
        seen: [
          { kind: 'word', at: place('e1') },
          { kind: 'wrote', at: place('e5'), paths: ['台账.csv'] },
          { kind: 'change', at: place('e6'), paths: ['名录.csv', '别名.csv'] },
        ],
        at: place('e8'),
      },
    })
  })

  it('goes on after a place, across a handoff, and stays at it when nothing came', async () => {
    const world = lineWorld()
    const history = createLineHistory(world.reads, changedIn)
    const first = world.says('一')
    const quiet = await history.since(TENANT, LINE, place(first), true)
    expect(quiet).toEqual({ kind: 'read', value: { seen: [], at: place(first) } })
    world.handsOff(2)
    const second = world.says('二')
    expect(await history.since(TENANT, LINE, place(first), true)).toMatchObject({
      value: { seen: [{ at: place(second) }], at: place(second) },
    })
  })

  it('without the calls leaves out what the agent wrote, and is where the history ends', async () => {
    const world = lineWorld()
    const history = createLineHistory(world.reads, changedIn)
    world.says('一')
    const end = world.calls('c1', 'Files', { command: 'write', path: 'a', text: 'x' })
    expect(await history.since(TENANT, LINE, null, false)).toMatchObject({
      value: { seen: [{ kind: 'word' }], at: place(end) },
    })
    expect(
      await createLineHistory(lineWorld().reads, changedIn).since(TENANT, LINE, null, false),
    ).toEqual({
      kind: 'read',
      value: { seen: [], at: beginningOf(LINE) },
    })
  })

  it('cannot be told while the history cannot be read, or for a tenant that is none', async () => {
    const world = lineWorld()
    const history = createLineHistory(world.reads, changedIn)
    expect(await history.since('nobody', LINE, null, true)).toEqual({ kind: 'unavailable' })
    world.state.pages = false
    expect(await history.since(TENANT, LINE, null, true)).toEqual({ kind: 'unavailable' })
    expect(await history.since(TENANT, LINE, null, false)).toEqual({ kind: 'unavailable' })
  })

  it('quotes the person in their own words, reads each once, and leaves out what is not there', async () => {
    const world = lineWorld()
    const history = createLineHistory(world.reads, changedIn)
    const hidden = { kind: 'text', text: 'for the model', visibility: { toHuman: false } }
    const said = world.says('顺便看看第一组', [
      hidden,
      { kind: 'text', text: 'put in', origin: 'mention' },
    ])
    const picture = world.says('')
    const places = { W1: place(said), W2: place(picture), W3: place('e99'), W4: 'nowhere' } as const
    expect(await history.quote(TENANT, LINE, places)).toEqual({
      W1: '顺便看看第一组',
      W2: '(no text: a picture, a file or a recording)',
    })
    const reads = world.entryReads()
    await history.quote(TENANT, LINE, { W1: place(said), W2: place(picture) })
    expect(world.entryReads()).toBe(reads)
  })
})

describe('the calls of a line', () => {
  const calls = (world: ReturnType<typeof lineWorld>) =>
    createLineCalls(world.reads, { stop: async () => 'closed' })

  it('are cited by their id in the session that cites them, or in full, with the file each was about', async () => {
    const world = lineWorld()
    world.calls('c1', 'Files', { command: 'read', path: '台账.csv' })
    world.handsOff(2)
    world.work.segment = { ordinal: 2 }
    const since = world.calls('c1', 'Files', { command: 'read', path: '合计.txt' })
    world.calls('c3', 'Shell', { command: 'execute', script: 'cat 合计.txt' })
    const cited = (refs: string[], from = beginningOf(LINE)) =>
      calls(world).cited(TENANT, LINE, refs, from)
    expect(await cited(['c1', 's1:c1', 'c3', 'made-up'])).toEqual({
      kind: 'read',
      value: [
        { given: 'c1', ref: 's2:c1', paths: ['合计.txt'] },
        { given: 's1:c1', ref: 's1:c1', paths: ['台账.csv'] },
        { given: 'c3', ref: 's2:c3', paths: [] },
      ],
    })
    expect(await cited(['c1', 'c3'], place(since))).toMatchObject({ value: [{ given: 'c3' }] })
    expect(await cited([])).toEqual({ kind: 'read', value: [] })
  })

  it('are looked for from the newest back, as far as they are and no further, however long ago the place is', async () => {
    const world = lineWorld()
    world.state.pageSize = 2
    const since = world.says('以后每处改动都写进日志')
    for (let n = 0; n < 2 * CITED_PAGE_LIMIT; n += 1)
      world.calls(`old-${String(n)}`, 'Files', { command: 'read', path: '台账.csv' })
    world.calls('c-last', 'Files', { command: 'read', path: '日志.md' })
    const cited = (refs: string[], from = place(since)) =>
      calls(world).cited(TENANT, LINE, refs, from)
    expect(await cited(['c-last'])).toEqual({
      kind: 'read',
      value: [{ given: 'c-last', ref: 's1:c-last', paths: ['日志.md'] }],
    })
    expect(world.state.read).toBe(1)
    world.state.read = 0
    expect(await cited(['c-last', 'made-up'])).toMatchObject({ value: [{ given: 'c-last' }] })
    expect(world.state.read).toBe(CITED_PAGE_LIMIT)
  })

  it('count from a place on: what ran before it is not found, even on the page the place is on', async () => {
    const world = lineWorld()
    world.calls('before', 'Shell', { command: 'execute', script: 'npm test' })
    const since = world.says('改成两种语言都要有')
    world.calls('after', 'Shell', { command: 'execute', script: 'npm test' })
    for (const pageSize of [1, 2, 3, 1000]) {
      world.state.pageSize = pageSize
      const found = await calls(world).cited(TENANT, LINE, ['before', 'after'], place(since))
      expect(found).toMatchObject({ kind: 'read', value: [{ given: 'after' }] })
    }
    expect(await calls(world).cited(TENANT, LINE, ['after'], place('gone'))).toEqual({
      kind: 'read',
      value: [{ given: 'after', ref: 's1:after', paths: [] }],
    })
    expect(await calls(world).cited(TENANT, LINE, ['before', 'made-up'], place('gone'))).toEqual({
      kind: 'unavailable',
    })
  })

  it('cannot be told while the line or its history cannot be read', async () => {
    const world = lineWorld()
    world.state.pages = false
    const cited = () => calls(world).cited(TENANT, LINE, ['c1'], beginningOf(LINE))
    expect(await cited()).toEqual({ kind: 'unavailable' })
    world.state.standing = 'unavailable'
    expect(await cited()).toEqual({ kind: 'unavailable' })
    expect(await calls(world).ended(TENANT, LINE, ['r1'])).toEqual({ kind: 'unavailable' })
  })

  it('are over unless they are in the background and have no end yet', async () => {
    const world = lineWorld()
    const record = (call: string, more: object = {}) => ({
      producer: { kind: 'tool', call },
      ...more,
    })
    world.work.backgroundCalls = [
      record('waits'),
      record('answered', { settled: 'input' }),
      record('lost', { ended: 'gone' }),
    ]
    expect(
      await calls(world).ended(TENANT, LINE, ['waits', 'answered', 'lost', 'unknown']),
    ).toEqual({
      kind: 'read',
      value: ['answered', 'lost', 'unknown'],
    })
  })
})

describe('a line as the work it is', () => {
  const sessions = (world: ReturnType<typeof lineWorld>) =>
    createLineSessions(world.reads, async () => {})

  it.each([
    ['conversation', {}],
    ['conversation', { relation: { kind: 'handoff' } }],
    ['unattended', { attendance: 'unattended' }],
    ['child', { relation: { kind: 'child' }, attendance: 'unattended' }],
    ['archived', { lifecycle: 'archived', relation: { kind: 'child' } }],
  ])('is %s', async (kind, more) => {
    const world = lineWorld()
    Object.assign(world.work, more)
    expect(await sessions(world).kind(TENANT, LINE)).toEqual({ kind: 'read', value: kind })
  })

  it('is none when there is no such work, and not told while it cannot be read', async () => {
    const world = lineWorld()
    world.state.standing = 'none'
    expect(await sessions(world).kind(TENANT, LINE)).toEqual({ kind: 'read', value: 'none' })
    world.state.standing = 'unavailable'
    expect(await sessions(world).kind(TENANT, LINE)).toEqual({ kind: 'unavailable' })
  })

  it('is told by the system under a source of its own, once the words are in the round in progress', async () => {
    const world = lineWorld()
    world.state.travels = 3
    const tell = (about: 'ending' | 'due') =>
      sessions(world).tell(TENANT, { session: LINE, request: 'r1', text: 'look again', about })
    expect(await tell('ending')).toBe('sent')
    expect(world.sent).toEqual([
      { source: LONG_RUN_SOURCES.ending, request: 'r1', text: 'look again' },
    ])
  })

  it('that did not take the words in time is told that is not known', async () => {
    const world = lineWorld()
    world.state.travels = 1_000
    const tell = (about: 'ending' | 'due') =>
      sessions(world).tell(TENANT, { session: LINE, request: about, text: 'x', about })
    expect(await tell('ending')).toBe('unknown')
    expect(await tell('due')).toBe('sent')
    world.state.send = { kind: 'refused' }
    expect(await tell('due')).toBe('refused')
    world.state.send = { kind: 'later' }
    expect(await tell('due')).toBe('unknown')
  })
})

it('declares its two sources for the system component it is given, and both wake', () => {
  const declared = longRunInputSources('long-run')
  expect(declared.map(({ name, wake }) => [name, wake])).toEqual([
    ['long-run.ending', 'always'],
    ['long-run.due', 'always'],
  ])
  expect(declared[0]?.accepts).toMatchObject({ subject: 'system', component: 'long-run' })
})
