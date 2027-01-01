import { Context } from '@deepseek-ai/cordis'
import { agentDefinitionCategoryPlugin } from '@omne-harness/agent-host-local/cordis'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import {
  assetCategoriesPlugin,
  broughtDefinitionsPlugin,
  categoryContributionPlugin,
} from '@omne-harness/assets-cordis-contract/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { HeldHolding, OfficialAsset } from '@omne-harness/assets'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { skillCategoryPlugin } from '@omne-harness/skill-host-local/cordis'
import { mcpCategoryPlugin } from '@omne-harness/mcp-host-local/cordis'
import { toolBodyContract, toolCategoryDisplay } from '@omne-harness/tool-contract'
import { toolToolsPoint } from '@omne-harness/tool-cordis-contract/cordis'
import { expect, it } from 'vitest'
import { offerServed } from '../../../src/rows/agent-adoptions/served-definitions.ts'
import { agentDefinitionCatalogKey } from '../../../src/rows/agent-adoptions/definition-catalog.ts'
import { agentAdoptionsRow } from '../../../src/rows/agent-adoptions/index.ts'
import { sortedHeld } from '../../../src/rows/agent-adoptions/services.ts'
import type { DefinitionLookup } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { heldOnRegistry } from '../../../src/rows/tenant-assets/held.ts'
import { provideTenantAssets } from '../../../src/rows/tenant-assets/service.ts'
import { fixtureTenant } from '../../entry/support.ts'
import { officialLayer, servedInMemory } from './definitions.ts'
import { releasedAdoptions, releasedDefinitions } from './released.ts'
import { deployed } from './support.ts'

const released = await releasedDefinitions()
const NAMES = ['alpha', 'beta']
const twoNamed = officialLayer(deployed())

const refOf = (tenant: TenantId): string => {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new Error('tenant')
  return encoded.value
}

type Tree = Readonly<{
  /** Leaves out the registry, the categories and the tenant assets. */
  bare?: boolean
  /** What each tenant holds when its assets are opened, by tenant text. */
  holds?: Readonly<Record<string, readonly HeldHolding[]>>
  /** Tenants whose assets cannot be opened. */
  closed?: readonly string[]
  /** Tenants whose store could not tell what it holds. */
  missed?: readonly string[]
  /** Tenants whose domain was never registered: they have no assets to open, and that is known. */
  unregistered?: readonly string[]
}>

/** The tenant assets as the row gives them, over a store that holds what the case says. */
const tenantAssets = (options: Tree) => ({
  name: 'tenant-assets',
  inject: ['assetCategories'],
  apply(ctx: Context) {
    const held = heldOnRegistry(
      () => ctx.assetCategories,
      () => undefined,
    )
    ctx.on('dynamis-cordis/changed', () => held.registryChanged())
    const store = { listHeld: async () => ({ kind: 'page', items: [], next: null }) } as never
    const opened = new Set<string>()
    const open = async (ref: string) => {
      if (options.closed?.includes(ref) || options.unregistered?.includes(ref)) return undefined
      if (opened.has(ref)) return store
      opened.add(ref)
      const port = held.heldOf(ref)
      if (options.missed?.includes(ref)) port.missed('unread')
      else port.sync(options.holds?.[ref] ?? [])
      return store
    }
    provideTenantAssets(ctx, {
      open,
      standing: async ref => (options.unregistered?.includes(ref) ? 'unregistered' : 'registered'),
      layerSources: held.sourcesOf(open),
      official: () => [],
      heldNames: held.namesOf,
    })
  },
})

const toolCategoryPlugin = categoryContributionPlugin(
  'tool-category',
  { contract: toolBodyContract(), display: toolCategoryDisplay },
  toolToolsPoint,
)

/** The row on a tree with the registry, the categories and the tenant assets, as the release has them. */
async function treeOf(definitions: readonly OfficialAsset[], options: Tree = {}) {
  const ctx = new Context()
  const rest = async () => {
    await ctx.plugin(DynamisService)
    await ctx.plugin(assetCategoriesPlugin)
    await ctx.plugin(toolCategoryPlugin)
    await ctx.plugin(skillCategoryPlugin)
    await ctx.plugin(mcpCategoryPlugin)
    await ctx.plugin(tenantAssets(options))
    await new Promise<void>(resolve => setImmediate(resolve))
  }
  if (options.bare !== true) await rest()
  offerServed(ctx, servedInMemory())
  await ctx.plugin(agentAdoptionsRow, releasedAdoptions)
  ctx.plugin(
    broughtDefinitionsPlugin(
      'test-definitions',
      agentDefinitionsPoint.name,
      definitions.map(({ capability, asset, version, body }) => ({
        name: capability.name,
        item: { asset, version },
        body,
      })),
    ),
  )
  await new Promise<void>(resolve => setImmediate(resolve))
  const catalog = ctx.get(agentDefinitionCatalogKey)
  if (catalog === undefined) throw new Error('the row does not provide the catalog')
  return { ctx, catalog, rest }
}

const catalogOf = async (definitions: readonly OfficialAsset[]) =>
  (await treeOf(definitions)).catalog

it('lists the definitions of the release to a tenant, each with its name, type and summary', async () => {
  const catalog = await catalogOf(released)
  expect(await catalog.visibleTo(fixtureTenant('a'))).toEqual([
    {
      name: 'coding',
      type: 'master',
      summary: expect.stringMatching(/^Builds, changes, fixes, reviews, and explains software/u),
    },
    {
      name: 'deep-research',
      type: 'master',
      summary: expect.stringMatching(/^Finds out what is so, in depth/u),
    },
    {
      name: 'examiner',
      type: 'non-master',
      summary: expect.stringMatching(/^Examines the work of another session for a goal/u),
    },
    {
      name: 'general-purpose',
      type: 'master',
      summary: expect.stringMatching(/^Works on anything the user brings/u),
    },
    {
      name: 'im-reply',
      type: 'non-master',
      summary: expect.stringMatching(/^Answers colleagues on the company IM/u),
    },
    {
      name: 'research-designer',
      type: 'non-master',
      summary: expect.stringMatching(/^Makes one finished report into a page/u),
    },
    {
      name: 'research-reader',
      type: 'non-master',
      summary: expect.stringMatching(/^Does one piece of work in an inquiry/u),
    },
    {
      name: 'work',
      type: 'master',
      summary: expect.stringMatching(/^Does office work of any kind/u),
    },
    {
      name: 'work-hand',
      type: 'non-master',
      summary: expect.stringMatching(/^Does one part of a larger piece of office work/u),
    },
  ])
})

it('says how the definition of a name stands to loops: the tools it references, and an open scope when it writes none', async () => {
  const catalog = await catalogOf(released)
  const coding = await catalog.loopStandingOf(fixtureTenant('a'), 'coding')
  expect(coding?.tools).toEqual(expect.arrayContaining(['Files', 'Shell']))
})

it('has no standing for a name the tenant does not see, and does not know one while what the tenant holds cannot be read', async () => {
  const catalog = await catalogOf(released)
  expect(await catalog.loopStandingOf(fixtureTenant('a'), 'nobody')).toBeNull()
  const { catalog: bare } = await treeOf(released, { bare: true })
  expect(await bare.loopStandingOf(fixtureTenant('a'), 'nobody')).toBeUndefined()
  expect(await bare.loopStandingOf(fixtureTenant('a'), 'coding')).toBeUndefined()
})

it('gives each entry nothing but the three members, frozen, in the order of their names', async () => {
  const catalog = await catalogOf(twoNamed)
  const listed = (await catalog.visibleTo(fixtureTenant('b'))) ?? []
  expect(listed.length).toBeGreaterThan(0)
  for (const entry of listed) {
    expect(Object.keys(entry).sort()).toEqual(['name', 'summary', 'type'])
    expect(Object.isFrozen(entry)).toBe(true)
  }
  expect(listed.map(entry => entry.name)).toEqual(NAMES)
})

it('does not know what a tenant sees while the categories and the assets are not there, and knows once they are', async () => {
  const { catalog, rest } = await treeOf(twoNamed, { bare: true })
  expect(await catalog.visibleTo(fixtureTenant('a'))).toBeUndefined()
  await rest()
  expect((await catalog.visibleTo(fixtureTenant('a')))?.length).toBeGreaterThan(0)
})

it('does not know while two plugins register the category, and knows again when one leaves', async () => {
  const { ctx, catalog } = await treeOf(twoNamed)
  const rival = ctx.plugin({ ...agentDefinitionCategoryPlugin, name: 'agent-definition-rival' })
  await rival.await()
  expect(await catalog.visibleTo(fixtureTenant('a'))).toBeUndefined()
  await rival.dispose()
  expect((await catalog.visibleTo(fixtureTenant('a')))?.length).toBeGreaterThan(0)
})

it('does not know what a tenant sees when its assets cannot be opened, and of one that could not tell what it holds knows the official names alone', async () => {
  const a = refOf(fixtureTenant('a'))
  const closed = await treeOf(twoNamed, { closed: [a] })
  expect(await closed.catalog.visibleTo(fixtureTenant('a'))).toBeUndefined()
  expect((await closed.catalog.visibleTo(fixtureTenant('b')))?.length).toBeGreaterThan(0)
  const missed = await treeOf(twoNamed, { missed: [a] })
  expect(await missed.catalog.listingOf(fixtureTenant('a'), 'mine')).toBeUndefined()
  expect(await missed.catalog.listingOf(fixtureTenant('a'), NAMES[0] ?? '')).not.toBeNull()
  expect((await missed.catalog.visibleTo(fixtureTenant('b')))?.length).toBeGreaterThan(0)
})

it('a tenant that never had assets holds nothing, and that is known: it sees every definition of the release and none of its own', async () => {
  const a = refOf(fixtureTenant('a'))
  const { catalog } = await treeOf(released, { unregistered: [a] })
  expect((await catalog.visibleTo(fixtureTenant('a')))?.map(entry => entry.name)).toEqual([
    'coding',
    'deep-research',
    'examiner',
    'general-purpose',
    'im-reply',
    'research-designer',
    'research-reader',
    'work',
    'work-hand',
  ])
  expect(await catalog.definitionReferences(fixtureTenant('a'))).toHaveLength(8)
  expect(await catalog.unusableTo(fixtureTenant('a'))).toEqual([])
})

it('does not know which definitions a tenant cannot use while its assets cannot be opened; one that holds none has none', async () => {
  const a = refOf(fixtureTenant('a'))
  const { catalog } = await treeOf(released, { closed: [a] })
  expect(await catalog.unusableTo(fixtureTenant('a'))).toBeUndefined()
  expect(await catalog.unusableTo(fixtureTenant('b'))).toEqual([])
})

it('a definition a tenant holds under the name of an official one does not take its place: the official one stays what it sees', async () => {
  const [first = ''] = NAMES
  const mine = {
    asset: 'tenant/AgentDefinition/own',
    version: 'v1',
    disabled: false,
    immutable: false,
    replaceLocked: false,
  }
  const holds = {
    [refOf(fixtureTenant('a'))]: [{ category: 'AgentDefinition', name: first, item: mine }],
  }
  const { catalog } = await treeOf(twoNamed, { holds })
  const seenByA = (await catalog.visibleTo(fixtureTenant('a')))?.map(entry => entry.name)
  expect(seenByA).toContain(first)
  expect(seenByA?.filter(name => name === first)).toHaveLength(1)
  const seenByB = (await catalog.visibleTo(fixtureTenant('b')))?.map(entry => entry.name)
  expect(seenByB).toContain(first)
})

it('answers for one name what the whole list gives for it, without reading the other names', async () => {
  const [first = ''] = NAMES
  const mine = {
    asset: 'tenant/AgentDefinition/own',
    version: 'v1',
    disabled: false,
    immutable: false,
    replaceLocked: false,
  }
  const holds = {
    [refOf(fixtureTenant('a'))]: [{ category: 'AgentDefinition', name: first, item: mine }],
  }
  for (const options of [{ holds }, { unregistered: [refOf(fixtureTenant('a'))] }]) {
    const { catalog } = await treeOf(twoNamed, options)
    const listed = (await catalog.visibleTo(fixtureTenant('a'))) ?? []
    for (const name of [...listed.map(entry => entry.name), 'nobody'])
      expect(await catalog.listingOf(fixtureTenant('a'), name)).toEqual(
        listed.find(entry => entry.name === name) ?? null,
      )
  }
  const a = refOf(fixtureTenant('a'))
  const closed = await treeOf(twoNamed, { closed: [a] })
  expect(await closed.catalog.listingOf(fixtureTenant('a'), 'mine')).toBeUndefined()
  expect(await closed.catalog.listingOf(fixtureTenant('a'), first)).toMatchObject({ name: first })
})

it('sorts what a tenant holds as a session made by each name would read it: usable, held and unusable with why, or not held at all', async () => {
  const definition = { name: 'reviewer', type: 'non-master', summary: 'Reviews.' }
  const lookups: Readonly<Record<string, DefinitionLookup>> = {
    reviewer: { kind: 'found', entry: {} as never, side: { definition, references: [] } as never },
    broken: { kind: 'absent', reason: 'the definition broken is not used: no summary', held: true },
    gone: { kind: 'absent', reason: 'no definition is named gone' },
  }
  const read = async (name: string) => lookups[name] as DefinitionLookup
  expect(await sortedHeld(['reviewer', 'broken', 'gone'], read)).toEqual({
    usable: [definition],
    unusable: [{ name: 'broken', reason: 'the definition broken is not used: no summary' }],
  })
  expect(await sortedHeld([], read)).toEqual({ usable: [], unusable: [] })
})

it('does not know what a tenant holds while one of the names cannot be read', async () => {
  const read = async (name: string): Promise<DefinitionLookup> =>
    name === 'unread'
      ? { kind: 'unavailable', diagnostic: 'the tenant layer cannot be read' }
      : { kind: 'absent', reason: 'not used', held: true }
  expect(await sortedHeld(['broken', 'unread'], read)).toBeUndefined()
})
