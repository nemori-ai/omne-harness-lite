import { Context } from '@deepseek-ai/cordis'
import { standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { Mention } from '@omne-harness/session-contract'
import {
  MENTION_SAYS_MOST,
  mentionSourceName,
  SESSION_MENTION_SOURCES_POINT,
  SessionMentionSourcesService,
  type MentionGiven,
  type MentionHost,
  type MentionSource,
} from '@omne-harness/session-cordis-contract/cordis'
import { expect, it, vi } from 'vitest'

const T1 = 't1' as never
const T2 = 't2' as never
const access = (tenant: never) => ({ principal: 'the person', tenant, session: 's' as never })
const mention: Mention = {
  source: 'notes',
  identity: '1',
  version: null,
  shown: '便签',
  by: 'interface',
  at: null,
  isDrafted: false,
}
const over = new AbortController()
const roots = [
  {
    workspace: 'w',
    instance: 'i',
    name: 'shop',
    directory: '/s',
    within: null,
    isMain: true,
    isWritable: true,
  },
]
const given: MentionHost['given'] = async ({ tenant, session }, signal) => ({
  principal: 'the session',
  tenant,
  session,
  roots,
  missing: [],
  signal,
})

const source = (over: Partial<MentionSource> = {}): MentionSource => ({
  title: '便签',
  icon: 'note',
  check: async () => ({ kind: 'here', version: 'v', isChanged: false }),
  write: async () => '便签 1。',
  ...over,
})

async function world(host: Partial<MentionHost> = {}) {
  const root = new Context()
  await root.plugin({
    name: 'tree',
    apply(ctx: Context) {
      new DynamisService(ctx)
    },
  })
  await root.plugin({
    name: 'point',
    inject: ['dynamis'],
    apply(ctx: Context) {
      new SessionMentionSourcesService(ctx, tenant => ['tenant', String(tenant)])
    },
  })
  const acting = await root.plugin({
    name: 'acting',
    inject: ['sessionMentionSources'],
    apply: (ctx: Context) => ctx.sessionMentionSources.workFor({ given, ...host }),
  })
  const put = (name: string, item: object, tenant?: string) =>
    root.plugin({
      name,
      inject: ['dynamis'],
      apply(ctx: Context) {
        ctx.dynamis.put(by => [
          {
            point: SESSION_MENTION_SOURCES_POINT,
            key: 'notes',
            id: '',
            scope: tenant === undefined ? [] : ['tenant', tenant],
            rank: 0,
            digest: `notes@${by.fiber}`,
            item,
          },
        ])
      },
    })
  return {
    root,
    put,
    acting,
    check: (tenant = T1) => root.sessionMentionSources.open(access(tenant), over.signal)(mention),
  }
}

it('asks the source that knows the thing, as the session and not as the person who spoke, with the roots of the session', async () => {
  const { root, check } = await world()
  const asked = vi.fn(async (_given: MentionGiven, _mention: Mention) => ({
    kind: 'here' as const,
    version: 'v',
    isChanged: false,
  }))
  await root.plugin({
    name: 'notes',
    inject: ['sessionMentionSources'],
    apply: (ctx: Context) =>
      ctx.sessionMentionSources.register(
        mentionSourceName('notes'),
        source({ check: asked, write: async () => '便签 1。\n  第二行\r\u2028第三行' }),
      ),
  })
  expect(await check()).toEqual({ kind: 'here', version: 'v', says: '便签 1。 第二行 第三行' })
  expect(asked).toHaveBeenCalledWith(
    {
      principal: 'the session',
      tenant: T1,
      session: 's',
      roots,
      missing: [],
      signal: expect.any(AbortSignal) as AbortSignal,
    },
    mention,
  )
})

it('is believed on which file of a workspace it is only where the deployment put it there', async () => {
  const file = { workspace: 'w', instance: 'i', path: 'a.md', atMs: 1 }
  const telling = source({
    check: async () => ({ kind: 'here', version: 'v', isChanged: false, file }),
  })
  for (const [tenant, told] of [
    [undefined, { file }],
    ['t1', {}],
  ] as const) {
    const { put, check } = await world()
    await put('theirs', telling, tenant)
    expect(await check()).toEqual({ kind: 'here', version: 'v', says: '便签 1。', ...told })
  }
})

it('one of a tenant is known to that tenant only, and to nobody once it is taken away', async () => {
  const { put, check } = await world()
  const held = await put('theirs', source(), 't1')
  expect(await check(T1)).toMatchObject({ kind: 'here' })
  expect(await check(T2)).toEqual({ kind: 'no-source' })
  await held.dispose()
  expect(await check(T1)).toEqual({ kind: 'no-source' })
})

it.each<readonly [string, object, object]>([
  [
    'that is gone',
    { check: async () => ({ kind: 'gone', movedTo: 'b' }) },
    { kind: 'gone', movedTo: 'b' },
  ],
  [
    'that cannot be read',
    { check: async () => ({ kind: 'unavailable', diagnostic: 'off' }) },
    { kind: 'unavailable', diagnostic: 'off' },
  ],
  [
    'whose source throws',
    { check: async () => Promise.reject(new Error('down')) },
    { kind: 'unavailable', diagnostic: 'down' },
  ],
  [
    'whose source writes nothing',
    { write: async () => Promise.reject(new Error('no words')) },
    { kind: 'unavailable', diagnostic: 'no words' },
  ],
  [
    'whose source answers something else',
    { check: async () => ({ kind: 'yes' }) },
    { kind: 'unavailable', diagnostic: 'notes gave no answer' },
  ],
  [
    'whose source writes more than a line may hold',
    { write: async () => 'x'.repeat(MENTION_SAYS_MOST + 1) },
    { kind: 'unavailable', diagnostic: 'notes wrote more than a line may hold' },
  ],
])('one %s is told so and never as found', async (_said, over, due) => {
  const { put, check } = await world()
  await put('notes', source(over as Partial<MentionSource>))
  expect(await check()).toEqual(due)
})

it('two of one name are no source to go by, and roots that cannot be told are not none', async () => {
  const two = await world()
  await two.put('a', source(), 't1')
  await two.put('b', source(), 't1')
  expect(await two.check()).toEqual({
    kind: 'unavailable',
    diagnostic: 'two sources are named notes',
  })
  const blind = await world({ given: async () => ({ unavailable: 'no roots now' }) })
  await blind.put('notes', source())
  expect(await blind.check()).toEqual({ kind: 'unavailable', diagnostic: 'no roots now' })
})

it('nothing is checked once nobody can act for a session', async () => {
  const { put, acting, check } = await world()
  await put('notes', source())
  expect(await check()).toMatchObject({ kind: 'here' })
  await acting.dispose()
  expect(await check()).toMatchObject({ kind: 'unavailable' })
})

it('what the session works in is asked once for all that one message points at', async () => {
  const told = vi.fn(given)
  const { root, put } = await world({ given: told })
  await put('notes', source())
  const check = root.sessionMentionSources.open(access(T1), over.signal)
  expect(await Promise.all([check(mention), check(mention)])).toMatchObject([
    { kind: 'here' },
    { kind: 'here' },
  ])
  expect(told).toHaveBeenCalledOnce()
})

it('its example is a source that works', async () => {
  const { root, put, check } = await world()
  const standing = standingOf(root.dynamis.registry(), SESSION_MENTION_SOURCES_POINT, [])
  if (standing.kind !== 'declared') throw new Error(standing.kind)
  const [, code = ''] = standing.contract.example?.split('mentions.js:\n') ?? []
  const made = (await import(`data:text/javascript,${encodeURIComponent(code)}`)) as {
    source: () => MentionSource
  }
  await put('notes', made.source())
  expect(await check()).toEqual({ kind: 'here', version: null, says: '便签 1。' })
})

it.each(['', 'Notes', 'notes.', 'a.b.c', 'a b'])('%j is no name of a source', name => {
  expect(() => mentionSourceName(name)).toThrow(TypeError)
})
