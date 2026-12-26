import { Context } from '@deepseek-ai/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { MentionsAsked } from '@omne-harness/session-contract'
import {
  SESSION_MENTION_SOURCES_POINT,
  SessionMentionSourcesService,
  type MentionHost,
  type MentionSource,
} from '@omne-harness/session-cordis-contract/cordis'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const T1 = 't1' as never
const access = (tenant = T1) => ({ principal: 'the person', tenant, session: 's' as never })
const given: MentionHost['given'] = async ({ tenant, session }, signal) => ({
  principal: 'the session',
  tenant,
  session,
  roots: [],
  missing: [{ name: 'shop', reason: 'moved' }],
  signal,
})
const asked = (over: Partial<MentionsAsked> = {}): MentionsAsked => ({
  opening: 'o',
  words: 'x',
  within: null,
  from: null,
  recent: [],
  used: [],
  ...over,
})
const source = (over: Partial<MentionSource> = {}): MentionSource => ({
  title: '便签',
  icon: 'note',
  check: async () => ({ kind: 'gone' }),
  write: async () => '',
  ...over,
})
const things = (...names: string[]) => ({
  things: names.map(name => ({ identity: name, name })),
})
const over = new AbortController().signal

async function world(sources: Record<string, MentionSource>, host: MentionHost = { given }) {
  const root = new Context()
  await root.plugin({ name: 'tree', apply: (ctx: Context) => void new DynamisService(ctx) })
  await root.plugin({
    name: 'point',
    inject: ['dynamis'],
    apply: (ctx: Context) =>
      void new SessionMentionSourcesService(ctx, tenant => ['tenant', String(tenant)]),
  })
  await root.plugin({
    name: 'acting',
    inject: ['sessionMentionSources'],
    apply: (ctx: Context) => ctx.sessionMentionSources.workFor(host),
  })
  const put = (key: string, item: MentionSource, scope: string[] = [], by = key) =>
    root.plugin({
      name: `put-${by}`,
      inject: ['dynamis'],
      apply: (ctx: Context) =>
        ctx.dynamis.put(fiber => [
          {
            point: SESSION_MENTION_SOURCES_POINT,
            key,
            id: '',
            scope,
            rank: 0,
            digest: `${by}@${fiber.fiber}`,
            item,
          },
        ]),
    })
  const held: Record<string, Awaited<ReturnType<typeof put>>> = {}
  for (const [key, item] of Object.entries(sources)) held[key] = await put(key, item)
  const service = root.sessionMentionSources
  const find = async (more?: Partial<MentionsAsked>, tenant = T1) => {
    const answer = await service.find(access(tenant), asked(more), over)
    return answer.kind === 'found'
      ? Object.fromEntries(answer.sources.map(each => [each.source, each.answer]))
      : answer
  }
  return { put, held, find, service }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('asks each source as the session, with what is its own, and fills in what it left out', async () => {
  const notes = vi.fn(async () => ({ things: [{ identity: '1', name: 'x.md', version: 'v' }] }))
  const { find, service } = await world({ notes: source({ find: notes }) })
  expect(await find()).toEqual({
    notes: {
      kind: 'found',
      things: [
        {
          identity: '1',
          name: 'x.md',
          version: 'v',
          shown: '@x.md',
          kind: '便签',
          icon: 'note',
          directory: '',
          workspace: null,
          match: null,
          why: null,
          opens: false,
          isIgnored: false,
          isLink: false,
        },
      ],
      unattached: [],
      missing: [],
      end: { kind: 'all' },
    },
  })
  const recent = [
    { source: 'notes', identity: '1', why: 'open' as const },
    { source: 'files', identity: '2', why: 'changed' as const },
  ]
  await service.find(access(), asked({ recent, from: [{ source: 'notes', after: 'p' }] }), over)
  expect(notes).toHaveBeenLastCalledWith(
    expect.objectContaining({
      principal: 'the session',
      missing: [{ name: 'shop', reason: 'moved' }],
    }),
    {
      opening: 'o',
      words: 'x',
      within: null,
      after: 'p',
      recent: [{ identity: '1', why: 'open' }],
      used: [],
    },
  )
})

it('asks only the source of what is looked within, and only those asked on from a place', async () => {
  const { find } = await world({
    notes: source({ find: async () => things('n') }),
    files: source({ find: async () => things('f') }),
    pointed: source(),
  })
  expect(Object.keys(await find())).toEqual(['files', 'notes'])
  expect(Object.keys(await find({ within: { source: 'files', identity: 'f' } }))).toEqual(['files'])
  expect(Object.keys(await find({ from: [{ source: 'notes', after: null }] }))).toEqual(['notes'])
})

it.each<readonly [string, () => Promise<never>]>([
  ['throws', () => Promise.reject(new Error('/home/li/secret'))],
  ['gives no list', async () => ({ things: 'all of them' }) as never],
  ['gives a thing with no name', async () => ({ things: [{ identity: '1' }] }) as never],
  [
    'gives far too many',
    async () => things(...Array.from({ length: 201 }, (_, at) => `n${String(at)}`)) as never,
  ],
])('one that %s is alone in having failed, and why is not told', async (_what, broken) => {
  const { find } = await world({
    notes: source({ find: broken }),
    files: source({ find: async () => things('f') }),
  })
  expect(await find()).toEqual({
    notes: { kind: 'unavailable', why: 'failed' },
    files: expect.objectContaining({ kind: 'found' }) as object,
  })
})

it('does not hold up what is found for a slow one, which is given the whole time when it is asked alone', async () => {
  let isStopped = false
  const slow: NonNullable<MentionSource['find']> = async ({ signal }) => {
    signal.addEventListener('abort', () => (isStopped = true), { once: true })
    await new Promise(resolve => setTimeout(resolve, 1_000))
    return things('n')
  }
  const { find } = await world({
    notes: source({ find: slow }),
    files: source({ find: async () => things('f') }),
  })
  const both = find()
  await vi.advanceTimersByTimeAsync(600)
  expect(await both).toMatchObject({
    notes: { kind: 'unavailable', why: 'late' },
    files: { kind: 'found' },
  })
  expect(isStopped).toBe(true)
  const alone = find({ from: [{ source: 'notes', after: null }] })
  await vi.advanceTimersByTimeAsync(1_000)
  expect(await alone).toMatchObject({ notes: { kind: 'found' } })
})

it('is answered after a moment, though a slow one would give half of what it has when it is told to stop', async () => {
  const slow: NonNullable<MentionSource['find']> = async ({ signal }) => {
    await new Promise<void>(resolve => {
      signal.addEventListener('abort', () => resolve(), { once: true })
    })
    return { ...things('half'), end: { kind: 'more', after: 'p', stopped: 'time' } }
  }
  const { find } = await world({
    notes: source({ find: slow }),
    files: source({ find: async () => things('f') }),
  })
  const both = find()
  await vi.advanceTimersByTimeAsync(300)
  expect(await both).toMatchObject({
    notes: { kind: 'unavailable', why: 'late' },
    files: { kind: 'found' },
  })
})

it('waits for no source for ever', async () => {
  const { find, service } = await world({
    notes: source({ find: () => new Promise(() => {}), locate: () => new Promise(() => {}) }),
  })
  const [found, located] = [find(), service.locate(access(), { path: '/a' }, over)]
  await vi.advanceTimersByTimeAsync(3_300)
  expect(await found).toEqual({ notes: { kind: 'unavailable', why: 'late' } })
  expect(await located).toEqual({ kind: 'unavailable' })
})

it('waits not for ever for what the session works in either', async () => {
  const { service } = await world(
    { files: source({ find: async () => things('f') }) },
    { given: () => new Promise(() => {}) },
  )
  const asking = Promise.all([
    service.find(access(), asked(), over),
    service.locate(access(), { path: '/f' }, over),
  ])
  await vi.advanceTimersByTimeAsync(3_000)
  expect(await asking).toEqual([{ kind: 'unavailable' }, { kind: 'unavailable' }])
})

it('two sources of one name are none, and one of a tenant is found by that tenant only', async () => {
  const { find, put } = await world({ files: source({ find: async () => things('f') }) })
  await put('theirs', source({ find: async () => things('t') }), ['tenant', 't1'])
  expect(Object.keys(await find())).toEqual(['files', 'theirs'])
  expect(Object.keys(await find({}, 't2' as never))).toEqual(['files'])
  await put('files', source({ find: async () => things('g') }), [], 'another')
  expect(await find()).toMatchObject({ files: { kind: 'unavailable', why: 'conflict' } })
})

it('gives nothing of a source that was taken away while it looked', async () => {
  let answer = (_found: ReturnType<typeof things>): void => {}
  const { find, held } = await world({
    notes: source({ find: () => new Promise(resolve => (answer = resolve)) }),
  })
  const asking = find()
  await vi.advanceTimersByTimeAsync(0)
  await held['notes']!.dispose()
  answer(things('n'))
  expect(await asking).toEqual({})
})

it('locates by the first source that knows the place, and by name asks the one named', async () => {
  const locate = vi.fn(async (_given: object, at: object) =>
    'path' in at && at.path !== '/f' ? null : { identity: 'f', name: 'f', version: 'v' },
  )
  const { service } = await world({
    pointed: source(),
    notes: source({ locate: async () => null }),
    files: source({ locate }),
  })
  const at = (place: Parameters<typeof service.locate>[1]) => service.locate(access(), place, over)
  expect(await at({ path: '/f' })).toMatchObject({
    kind: 'located',
    found: { source: 'files', thing: { identity: 'f', version: 'v', shown: '@f' } },
  })
  expect(await at({ path: '/g' })).toEqual({ kind: 'located', found: null })
  expect(await at({ source: 'files', identity: 'f' })).toMatchObject({ found: { source: 'files' } })
  expect(locate).toHaveBeenLastCalledWith(expect.anything(), { identity: 'f' })
  expect(await at({ source: 'notes', identity: 'f' })).toEqual({ kind: 'located', found: null })
  expect(await at({ source: 'pointed', identity: 'f' })).toEqual({ kind: 'unavailable' })
  expect(await at({ source: 'nobody', identity: 'f' })).toEqual({ kind: 'located', found: null })
})

it('one of a tenant does not take what one of the deployment knows', async () => {
  const theirs = vi.fn(async () => ({ identity: 'x', name: 'x' }))
  const { service, put } = await world({
    files: source({ locate: async () => ({ identity: 'f', name: 'f' }) }),
  })
  await put('a-first', source({ locate: theirs }), ['tenant', 't1'])
  const located = await service.locate(access(), { path: '/f' }, over)
  expect(located).toMatchObject({ kind: 'located', found: { source: 'files' } })
  expect(theirs).not.toHaveBeenCalled()
})

it('one that cannot tell is not told as nothing being there', async () => {
  const { service } = await world({
    notes: source({ locate: () => Promise.reject(new Error('off')) }),
    files: source({ locate: async () => null }),
  })
  expect(await service.locate(access(), { path: '/g' }, over)).toEqual({ kind: 'unavailable' })
})

it('nothing is looked for while nobody can act for the session', async () => {
  const find = vi.fn(async () => things('f'))
  const { service } = await world(
    { files: source({ find }) },
    { given: async () => ({ unavailable: 'x' }) },
  )
  expect(await service.find(access(), asked(), over)).toEqual({ kind: 'unavailable' })
  expect(await service.locate(access(), { path: '/f' }, over)).toEqual({ kind: 'unavailable' })
  expect(find).not.toHaveBeenCalled()
})
