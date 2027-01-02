import { Context } from '@deepseek-ai/cordis'
import { DynamisService, type DeploymentEntry } from '@omne-harness/dynamis-cordis/cordis'
import type { ContextBlockKey, ScopeRef } from '@omne-harness/runtime-context-contract'
import {
  RuntimeContextService,
  RuntimeContextTenantBlocksService,
  TENANT_BLOCKS_POINT,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { CONTRIBUTED_UNAVAILABLE } from '@omne-harness/session-adapters/cordis'
import {
  SESSION_CONTEXT_BLOCKS_POINT,
  SessionContextBlocksService,
  SessionScopeLookupService,
  SessionService,
  type SessionContextBlock,
  type StandingSessionBlock,
} from '@omne-harness/session-cordis-contract/cordis'
import type { SessionOperationId } from '@omne-harness/session-contract'
import { expect, it } from 'vitest'
import { tenantScope, tenantText } from '../../../src/entry/tenant-scope.ts'
import { EXTERNAL_ROWS_KEY } from '../../../src/external-standing.ts'
import { pluginServerKey } from '../../../src/rows/plugin-server/service.ts'
import { tenantBlockForm } from '../../../src/rows/plugin-storage/block-form.ts'
import { blockContributors } from '../../../src/rows/session-ad03/block-contributors.ts'
import {
  createTenantBlocks,
  type TenantBlocksInput,
} from '../../../src/rows/session-ad03/tenant-blocks.ts'
import { fixtureTenant } from '../../entry/support.ts'

const tenant = fixtureTenant('a')
const scope = { ref: 'scope-1' } as ScopeRef
const session = 'ses-1' as never
const work = {
  creation: {} as never,
  definition: {} as never,
  residents: [],
  run: { kind: 'none' as const },
  revisions: { workspace: '0', declarations: '0' },
  contextScopes: [
    { generation: '1', scope: 'scope-1', operation: 'op-1' as SessionOperationId, ended: null },
  ],
}
const reads = (value: unknown): SessionContextBlock => ({ read: async () => value })

/** The blocks of one tenant over a runtime that records what each producer gives. */
async function scene(
  refuse: readonly string[] = [],
  from?: (root: Context) => Promise<Pick<TenantBlocksInput, 'standing' | 'taken' | 'withdrawn'>>,
) {
  const root = new Context()
  const given: [string, unknown][] = []
  const live = new Set<string>()
  let registered = 0
  class Runtime extends RuntimeContextService<unknown> {
    readonly registerProducer = (async (_by: unknown, { key }: { key: string }) => {
      if (refuse.includes(key)) return { kind: 'refused', reason: 'unauthorized' }
      registered += 1
      live.add(key)
      return {
        kind: 'registered',
        handle: {
          publish: async ({ value }: { value: unknown }) => (
            given.push([key, value]),
            { kind: 'published' }
          ),
          invalidate: async () => ({ kind: 'invalidated', scopes: [] }),
          dispose: async () => void live.delete(key),
        },
      }
    }) as never
    readonly prepareRegistration = undefined as never
    readonly issueEligibility = undefined as never
    readonly revokeEligibility = undefined as never
    readonly applyCommit = undefined as never
    readonly beginReplay = undefined as never
    readonly finishReplay = undefined as never
    readonly letGo = undefined as never
    readonly bind = undefined as never
  }
  class Scopes extends SessionScopeLookupService {
    readonly lookup = async () => ({ kind: 'unknown' as const })
  }
  class Sessions extends SessionService<unknown> {
    readonly work = {} as never
    readonly management = {} as never
    readonly reconciliation = {} as never
    readonly history = {} as never
  }
  for (const service of [Runtime, Scopes, Sessions])
    await root.plugin({ name: service.name, apply: ctx => void new service(ctx) })
  let point: readonly StandingSessionBlock[] | null = []
  const taken = new Set<string>()
  const coming = new Set<string>()
  const warned: string[] = []
  const blocks = createTenantBlocks(root, {
    tenant,
    principal: 'producer',
    coordinator: async () => ({ ok: 'coordinator' }),
    standing: () => point,
    taken: (_tenant, key) => taken.has(key),
    withdrawn: (_tenant, key) => !coming.has(key),
    ...(await from?.(root)),
    warn: message => warned.push(message),
  })
  const step = (held: readonly ContextBlockKey[] = []) =>
    blocks
      .settle({ session, scope, work, seats: { held: new Set(held), revision: 7 } })
      .then(changes => changes.map(({ kind, key, basedOn }) => [kind, key, basedOn]))
  return {
    root,
    blocks,
    given,
    live,
    taken,
    coming,
    warned,
    step,
    registered: () => registered,
    puts: (now: Readonly<Record<string, SessionContextBlock | 'conflict'>> | null) => {
      point =
        now && Object.entries(now).map(([key, block]) => ({ key: key as ContextBlockKey, block }))
    },
  }
}

it('lets a block in when it has something to tell, and then gives the value it has at each step', async () => {
  const s = await scene()
  s.puts({ 'notes.b': reads('b'), 'notes.a': reads('a'), 'notes.none': reads(null) })
  expect(await s.step()).toEqual([
    ['add', 'notes.a', 7],
    ['add', 'notes.b', 8],
  ])
  expect(s.given).toEqual([])
  expect(await s.step(['notes.a', 'notes.b'])).toEqual([])
  expect(await s.step(['notes.a', 'notes.b'])).toEqual([])
  expect(s.given).toEqual([
    ['notes.b', { value: 'b' }],
    ['notes.a', { value: 'a' }],
  ])
  await s.root.fiber.dispose()
})

it('tells a block that throws, cannot answer or is put twice as unavailable, and leaves the others as they are', async () => {
  const s = await scene()
  const held = ['notes.throws', 'notes.unread', 'notes.twice', 'notes.good'] as const
  s.puts({
    'notes.throws': {
      read: () => {
        throw new Error('a bug of the contributor')
      },
    },
    'notes.unread': reads(undefined),
    'notes.twice': 'conflict',
    'notes.good': reads(1),
  })
  expect(await s.step(held)).toEqual([])
  expect(s.given).toEqual([
    ['notes.throws', { unavailable: CONTRIBUTED_UNAVAILABLE.unreadable }],
    ['notes.unread', { unavailable: CONTRIBUTED_UNAVAILABLE.unreadable }],
    ['notes.twice', { unavailable: CONTRIBUTED_UNAVAILABLE.conflict }],
    ['notes.good', { value: 1 }],
  ])
  await s.root.fiber.dispose()
})

it('takes the block out of the scope once its contributor is gone, also when this process never saw it, and keeps all while the point cannot be read', async () => {
  const s = await scene()
  s.puts({ 'notes.a': reads('a') })
  await s.step(['notes.a'])
  s.puts(null)
  expect(await s.step(['notes.a'])).toEqual([])
  expect([...s.live]).toEqual(['notes.a'])
  s.puts({})
  expect(await s.step(['notes.a', 'before.restart'])).toEqual([
    ['remove', 'notes.a', 7],
    ['remove', 'before.restart', 8],
  ])
  expect([...s.live]).toEqual([])
  await s.root.fiber.dispose()
})

it('tells a registered block that is not on the point as unreadable until it is known to be withdrawn, also one this process never saw, and lets it into no other scope', async () => {
  const s = await scene()
  s.coming.add('before.restart')
  expect(await s.step(['before.restart'])).toEqual([])
  const unreadable = { unavailable: CONTRIBUTED_UNAVAILABLE.unreadable }
  expect(s.given).toEqual([['before.restart', unreadable]])
  expect(await s.step()).toEqual([])
  expect([...s.live]).toEqual(['before.restart'])
  s.puts({ 'before.restart': reads('back') })
  expect(await s.step(['before.restart'])).toEqual([])
  expect(s.given.at(-1)).toEqual(['before.restart', { value: 'back' }])
  expect(s.registered()).toBe(1)
  s.puts({})
  s.coming.clear()
  expect(await s.step(['before.restart'])).toEqual([['remove', 'before.restart', 7]])
  expect([...s.live]).toEqual([])
  await s.root.fiber.dispose()
})

it('takes no registered block out while the point cannot be read, also in a process that never saw it', async () => {
  const s = await scene()
  s.puts(null)
  expect(await s.step(['before.restart'])).toEqual([])
  expect([...s.live]).toEqual(['before.restart'])
  await s.root.fiber.dispose()
})

it('takes a registered block out once its key is declared elsewhere', async () => {
  const s = await scene()
  s.puts({ 'notes.a': reads('a') })
  await s.step(['notes.a'])
  s.taken.add('notes.a')
  s.coming.add('notes.a')
  expect(await s.step(['notes.a'])).toEqual([['remove', 'notes.a', 7]])
  s.puts({})
  expect(await s.step(['notes.a'])).toEqual([['remove', 'notes.a', 7]])
  await s.root.fiber.dispose()
})

/** The two points themselves, and who the assembly says may still put a block. */
async function onPoints() {
  const assembly: { wants: boolean | undefined; rowsUp: boolean } = { wants: false, rowsUp: true }
  const s = await scene([], async root => {
    await root.plugin(DynamisService)
    await root.plugin({
      name: 'points',
      apply(ctx) {
        new RuntimeContextTenantBlocksService(ctx, tenantScope)
        new SessionContextBlocksService(ctx, tenantScope)
      },
    })
    root.provide(pluginServerKey, {
      wants: (of: string, point: string, key: string) =>
        of === tenantText(tenant) && point === SESSION_CONTEXT_BLOCKS_POINT && key === 'notes.a'
          ? assembly.wants
          : false,
    })
    root.provide(EXTERNAL_ROWS_KEY, () => assembly.rowsUp)
    return {
      standing: of => root.sessionContextBlocks.current(of),
      ...blockContributors(root),
    }
  })
  const puts = (point: string, item: unknown, key = 'notes.a') =>
    s.root.plugin({
      name: `plugin:${point}`,
      inject: ['dynamis'],
      apply(ctx) {
        const entry: Omit<DeploymentEntry, 'major'> = { point, key, digest: point, item }
        ctx.dynamis.put([{ id: '', rank: 0, scope: tenantScope(tenant), ...entry }])
      },
    })
  return { ...s, assembly, puts }
}

it('counts no block whose key the same plugin puts on the point of the tenant-level scope, says so once, and counts it once that one is gone', async () => {
  const s = await onPoints()
  const mine = await s.puts(SESSION_CONTEXT_BLOCKS_POINT, reads('mine'))
  const form = tenantBlockForm(async () => ({ kind: 'none' }))
  const bind = () => ({ ports: {}, close: () => undefined })
  const item = form({ from: 'a' }, { key: 'notes.a', plugin: 'notes', bind })
  const tenantLevel = await s.puts(TENANT_BLOCKS_POINT, item)
  expect(await s.step()).toEqual([])
  expect(await s.step()).toEqual([])
  expect(s.warned.filter(each => each.includes('notes.a'))).toHaveLength(1)
  await tenantLevel.dispose()
  expect(await s.step()).toEqual([['add', 'notes.a', 7]])
  await mine.dispose()
  await s.root.fiber.dispose()
})

it('takes a registered block for withdrawn only when no plugin of the tenant is to put it and every external row is up', async () => {
  const s = await onPoints()
  const step = () => s.step(['notes.a'])
  for (const [wants, rowsUp, gone] of [
    [undefined, true, false],
    [true, true, false],
    [false, false, false],
    [false, true, true],
  ] as const) {
    Object.assign(s.assembly, { wants, rowsUp })
    expect(await step(), JSON.stringify({ wants, rowsUp })).toEqual(
      gone ? [['remove', 'notes.a', 7]] : [],
    )
  }
  await s.root.fiber.dispose()
})

it('asks the new version of a contributor without a new producer', async () => {
  const s = await scene()
  s.puts({ 'notes.a': reads('old') })
  await s.step(['notes.a'])
  s.puts({ 'notes.a': reads('new') })
  await s.step(['notes.a'])
  expect(s.given.map(([, value]) => value)).toEqual([{ value: 'old' }, { value: 'new' }])
  expect(s.registered()).toBe(1)
  await s.root.fiber.dispose()
})

it('counts no contributed block under a key declared elsewhere or refused a producer, and says so', async () => {
  const s = await scene(['notes.refused'])
  s.taken.add('goal.examining')
  s.puts({ 'goal.examining': reads('mine'), 'notes.refused': reads(1), 'notes.a': reads('a') })
  expect(await s.step()).toEqual([['add', 'notes.a', 7]])
  await s.step()
  expect(s.warned.filter(each => each.includes('goal.examining'))).toHaveLength(1)
  expect(s.warned.some(each => each.includes('notes.refused'))).toBe(true)
  await s.root.fiber.dispose()
})

it('writes no removal of a registered block whose producer is refused, and says once that it could not start', async () => {
  const s = await scene(['notes.refused'])
  s.puts({ 'notes.refused': reads(1), 'notes.a': reads('a') })
  for (const _ of [1, 2])
    await expect(s.step(['notes.a', 'notes.refused'])).rejects.toThrow('notes.refused')
  expect(s.warned.filter(each => each.includes('notes.refused'))).toHaveLength(1)
  await s.root.fiber.dispose()
})

it('stands only when every block of the release stands, and gives those as they are read', async () => {
  const born = (key: ContextBlockKey) => ({
    ...reads({ examining: null }),
    born: { key, producer: { producer: key }, declaration: {} as never },
  })
  const s = await scene(['model.refused'])
  s.taken.add('goal.examining')
  s.puts({ 'goal.examining': born('goal.examining') })
  expect(await s.blocks.ensure()).toBe(true)
  expect(await s.step()).toEqual([])
  expect(s.given).toEqual([['goal.examining', { examining: null }]])
  s.puts({ 'goal.examining': born('goal.examining'), 'model.refused': born('model.refused') })
  expect(await s.blocks.ensure()).toBe(false)
  await s.blocks.dispose()
  expect([...s.live]).toEqual([])
  await s.root.fiber.dispose()
})
