import { ownerSources } from './sources.ts'
import { afterEach, expect, it } from 'vitest'
import type { z } from 'zod'
import {
  SettingsOwnerProjectionSchema,
  type SettingsPageKeySchema,
} from '@omne-harness/settings-local'
import { assetsSettingsProjectionCommand, assetsSqlMaterials } from '../src/index.ts'
import { createCategoryPoint, type CategoryContribution } from '@omne-harness/assets'
import {
  definition,
  grants,
  noteBody,
  openWorld,
  pinned,
  service,
  target,
  type World,
} from './world.ts'
const worlds: World[] = []
async function open(setup = true) {
  const world = await openWorld()
  worlds.push(world)
  if (setup) await world.setup()
  return world
}
afterEach(async () => {
  await Promise.all(worlds.splice(0).map(world => world.close()))
})
it('captures actual declared asset targets and never invents a runtime selection', async () => {
  const world = await open()
  const result = await world.capture()
  expect(result.kind).toBe('committed')
  if (result.kind !== 'committed') throw new Error('capture failed')
  const fact = SettingsOwnerProjectionSchema.parse(result.responses[0]?.reply.response)
  expect(fact.views).toHaveLength(1)
  expect(fact.views[0]).toMatchObject({
    target,
    asset: { category: 'service', name: 'example' },
    definition: { items: [{ id: 'enabled', default: { kind: 'value', value: false } }] },
    grants,
    sources: ownerSources('tenant'),
  })
  for (const request of [
    { mode: 'runtime' as const, targets: [] },
    {
      targets: [
        {
          kind: 'independent' as const,
          providerId: 'example',
          definitionId: 'preferences',
          scopeRef: 'tenant-a',
        },
      ],
    },
  ]) {
    const captured = await world.capture(request)
    expect(captured.kind).toBe('committed')
    if (captured.kind === 'committed')
      expect(
        SettingsOwnerProjectionSchema.parse(captured.responses[0]?.reply.response).views,
      ).toEqual([])
  }
  const runtime = await world.capture({
    mode: 'runtime',
    targets: [target],
    selectionRef: 'consumer-selected',
  })
  expect(runtime.kind).toBe('committed')
  if (runtime.kind === 'committed')
    expect(
      SettingsOwnerProjectionSchema.parse(runtime.responses[0]?.reply.response).views,
    ).toHaveLength(1)
})
it('safely rejects removed, nonexistent, cross-scope and cross-domain projection bindings', async () => {
  const world = await open()
  for (const wrong of [
    { ...target, scopeRef: 'tenant-b' },
    { ...target, holdingRef: 'missing' },
  ])
    expect((await world.capture({ targets: [wrong] })).kind).toBe('rolled_back')
  const result = await world.storage.commit({
    identity: {
      ...world.domain,
      operation: 'projection.misbound',
      protocolVersion: '2',
      operationKey: 'misbound',
    },
    combinationVersion: world.combination.combinationVersion,
    manifestDigest: world.combination.manifestDigest,
    commands: [
      assetsSettingsProjectionCommand(
        {
          domain: { ...world.domain, scope: { kind: 'tenant', tenant: 'tenant-b' } },
          principalRef: 'alice',
          captureId: 'misbound',
          request: {
            deploymentRef: 'deployment',
            mode: 'management',
            targets: [],
            selectionRef: null,
          },
        },
        { excluded: [] },
      ),
    ],
  })
  expect(result.kind).toBe('rolled_back')
  await world.owner.changeHolding({
    operationId: 'remove',
    holdingRef: 'holding-a',
    scopeRef: 'tenant-a',
    expectedRevision: 1,
    change: { kind: 'remove' },
  })
  expect((await world.capture({ targets: [target] })).kind).toBe('rolled_back')
  const empty = await world.capture()
  expect(empty.kind).toBe('committed')
  if (empty.kind === 'committed')
    expect(SettingsOwnerProjectionSchema.parse(empty.responses[0]?.reply.response).views).toEqual(
      [],
    )
})
it('returns an empty projection for a tenant with no asset publications', async () => {
  const world = await open(false)
  const result = await world.capture()
  expect(result.kind).toBe('committed')
  if (result.kind === 'committed')
    expect(SettingsOwnerProjectionSchema.parse(result.responses[0]?.reply.response).views).toEqual(
      [],
    )
})
it('refuses management overflow instead of truncating 129 real holdings into success', async () => {
  const world = await open(false)
  for (let index = 0; index < 129; index++) {
    const assetRef = `asset-${index}`,
      holdingRef = `holding-${index}`
    expect(
      await world.owner.publish({
        operationId: `publish-${index}`,
        assetRef,
        pinned: pinned('1', false, `service-${index}`),
        expectedRevision: 0,
      }),
    ).toMatchObject({ kind: 'committed' })
    expect(
      await world.owner.hold({
        operationId: `hold-${index}`,
        assetRef,
        holdingRef,
        scopeRef: 'tenant-a',
        selection: { kind: 'follow' },
        sources: ownerSources('tenant'),
        grants,
      }),
    ).toMatchObject({ kind: 'committed' })
  }
  const result = await world.capture()
  expect(result.kind).toBe('rolled_back')
  if (result.kind !== 'rolled_back') throw new Error('expected rejection')
  expect(result.responses.at(-1)?.reply).toMatchObject({
    kind: 'conflict',
    basis: { failure: { kind: 'rejected', reason: 'limit_exceeded' } },
  })
  const explicit = await world.capture({ targets: [{ ...target, holdingRef: 'holding-128' }] })
  expect(explicit.kind).toBe('committed')
}, 30000)
async function serviceAndNoteWorld() {
  const point = createCategoryPoint()
  point.contribute(service)
  point.contribute({
    contract: { ...service.contract, category: 'note' },
    display: { title: 'Note', summary: 'A second category that exists only in these tests.' },
    point: 'note.items',
  })
  const world = await openWorld({ categories: point })
  worlds.push(world)
  return world
}
async function holdOne(world: World, category: 'service' | 'note', name: string) {
  const assetRef = `${category}-asset-${name}`
  const published = await world.owner.publish({
    operationId: `publish-${name}`,
    assetRef,
    pinned: category === 'service' ? pinned('1', false, name) : noteBody(name),
    expectedRevision: 0,
  })
  expect(published).toMatchObject({ kind: 'committed' })
  const held = await world.owner.hold({
    operationId: `hold-${name}`,
    assetRef,
    holdingRef: `holding-${name}`,
    scopeRef: 'tenant-a',
    selection: { kind: 'follow' },
    sources: ownerSources('tenant'),
    grants,
  })
  expect(held).toMatchObject({ kind: 'committed' })
}
function capturedRefs(result: Awaited<ReturnType<World['capture']>>): string[] {
  if (result.kind !== 'committed') throw new Error('capture failed')
  const views = SettingsOwnerProjectionSchema.parse(result.responses[0]?.reply.response).views
  return views.flatMap(view => (view.target.kind === 'asset' ? [view.target.holdingRef] : []))
}
it('leaves out the holdings of the categories the caller excludes, so they do not count to the limit', async () => {
  const world = await serviceAndNoteWorld()
  const holdAll = async (category: 'service' | 'note', count: number) => {
    for (let index = 0; index < count; index++)
      await holdOne(world, category, `${category}-${index}`)
  }
  await holdAll('service', 6)
  await holdAll('note', 130)
  expect(capturedRefs(await world.capture({}, { excluded: ['note'] }))).toEqual(
    [0, 1, 2, 3, 4, 5].map(index => `holding-service-${index}`),
  )
  const both = await world.capture()
  expect(both.kind).toBe('rolled_back')
  if (both.kind !== 'rolled_back') throw new Error('expected rejection')
  expect(both.responses.at(-1)?.reply).toMatchObject({
    basis: { failure: { kind: 'rejected', reason: 'limit_exceeded' } },
  })
}, 60000)
type PageKey = NonNullable<z.infer<typeof SettingsPageKeySchema>>
/** Every page from the first, each with what is done before the next one is read. */
async function pagesOf(
  world: World,
  page: Readonly<{ limit: number; categories?: string[] }>,
  between: (read: number) => Promise<void> = async () => {},
) {
  const pages: string[][] = []
  const extents = new Set<string>()
  let after: PageKey | null = null
  do {
    const result: Awaited<ReturnType<World['capture']>> = await world.capture({
      page: { kind: 'asset', after, ...page },
    })
    if (result.kind !== 'committed') throw new Error('capture failed')
    const fact = SettingsOwnerProjectionSchema.parse(result.responses[0]?.reply.response)
    pages.push(fact.views.map(view => view.asset!.name))
    extents.add(fact.page!.extent)
    after = fact.page!.next
    await between(pages.length)
  } while (after !== null)
  return { pages, extents }
}
const noSettings = { ...service.contract, category: 'note', settings: () => null }
async function pagedWorld(
  contract: Pick<CategoryContribution['contract'], 'settings'> = service.contract,
) {
  const point = createCategoryPoint()
  point.contribute({ ...service, contract: { ...service.contract, ...contract } })
  point.contribute({
    contract: noSettings,
    display: { title: 'Note', summary: 'A second category that exists only in these tests.' },
    point: 'note.items',
  })
  const world = await openWorld({ categories: point })
  worlds.push(world)
  return world
}
const numbered = (count: number) =>
  Array.from({ length: count }, (_, at) => `n${String(at).padStart(3, '0')}`)
it.each([
  [129, [100, 29]],
  [300, [100, 100, 100]],
])(
  '%i holdings are read page by page, each once and in order, beside holdings with no settings',
  async (count, sizes) => {
    const world = await pagedWorld()
    const names = numbered(count)
    for (const name of names) await holdOne(world, 'service', name)
    for (let at = 0; at < 70; at++) await holdOne(world, 'note', `note-${String(at)}`)
    const { pages, extents } = await pagesOf(world, { limit: 100 })
    expect(pages.map(page => page.length)).toEqual(sizes)
    expect(pages.flat()).toEqual(names)
    expect(extents.size).toBe(1)
    expect((await pagesOf(world, { limit: 100, categories: ['note'] })).pages.flat()).toEqual([])
    expect((await world.capture()).kind).toBe('rolled_back')
  },
  120_000,
)
it('what is held all along is on one page each, whatever comes or goes between two pages, and the extent tells that something did', async () => {
  const world = await pagedWorld()
  const names = numbered(30)
  for (const name of names) await holdOne(world, 'service', name)
  const { pages, extents } = await pagesOf(world, { limit: 10 }, async read => {
    if (read === 1)
      await world.owner.changeHolding({
        operationId: 'remove',
        holdingRef: 'holding-n003',
        scopeRef: 'tenant-a',
        expectedRevision: 1,
        change: { kind: 'remove' },
      })
    if (read === 2) await holdOne(world, 'service', 'a-before')
    if (read === 2) await holdOne(world, 'service', 'n025b')
  })
  const read = pages.flat()
  expect(read).toEqual([...names.slice(0, 26), 'n025b', ...names.slice(26)])
  expect(extents.size).toBe(3)
}, 60_000)
it('a page may begin with the holding at its key, or after it', async () => {
  const world = await pagedWorld()
  for (const name of numbered(4)) await holdOne(world, 'service', name)
  const namesFrom = async (inclusive: boolean) => {
    const page = { kind: 'asset' as const, after: ['service', 'n001'] as PageKey, limit: 2 }
    const result = await world.capture({
      page: inclusive ? { ...page, inclusive: true as const } : page,
    })
    if (result.kind !== 'committed') throw new Error('capture failed')
    const fact = SettingsOwnerProjectionSchema.parse(result.responses[0]?.reply.response)
    return fact.views.map(view => view.asset!.name)
  }
  expect(await namesFrom(true)).toEqual(['n001', 'n002'])
  expect(await namesFrom(false)).toEqual(['n002', 'n003'])
})
it('a page ends early where what its holdings declare takes too much', async () => {
  const words = (length: number) => 'w'.repeat(length)
  const world = await pagedWorld({
    settings: () => {
      const made = definition()
      const [item] = made.items
      return {
        ...made,
        items: Array.from({ length: 100 }, (_, at) => ({
          ...item!,
          id: `item-${String(at)}`,
          presentation: { ...item!.presentation, description: words(500) },
        })),
      }
    },
  })
  const names = numbered(20)
  for (const name of names) await holdOne(world, 'service', name)
  const { pages } = await pagesOf(world, { limit: 100 })
  expect(pages.flat()).toEqual(names)
  expect(pages.length).toBeGreaterThan(1)
  expect(Math.max(...pages.map(page => page.length))).toBeLessThan(10)
}, 60_000)
it('a capture within given holdings takes only those held of them, however many more the tenant holds', async () => {
  const world = await pagedWorld()
  for (const name of numbered(130)) await holdOne(world, 'service', name)
  const within = ['holding-n129', 'holding-n001', 'holding-gone']
  expect(capturedRefs(await world.capture({}, { excluded: [], within }))).toEqual([
    'holding-n001',
    'holding-n129',
  ])
  expect(capturedRefs(await world.capture({}, { excluded: [], within: [] }))).toEqual([])
  const named = { targets: [{ ...target, holdingRef: 'holding-gone' }] }
  expect((await world.capture(named)).kind).toBe('rolled_back')
}, 60_000)
it('orders the holdings of several categories by holding, as one scan of every holding would', async () => {
  const world = await serviceAndNoteWorld()
  await holdOne(world, 'service', 'a')
  await holdOne(world, 'note', 'b')
  await holdOne(world, 'service', 'c')
  expect(capturedRefs(await world.capture())).toEqual(['holding-a', 'holding-b', 'holding-c'])
}, 60000)
it('provides only the projection fact and the publication fact', () => {
  expect(assetsSqlMaterials().participants[0]?.providesFacts.map(fact => fact.key)).toEqual([
    'settings.assets-projection',
    'assets.current-publication',
  ])
})
