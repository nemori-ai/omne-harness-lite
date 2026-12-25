import type { Context } from '@deepseek-ai/cordis'
import type { AssetCategoriesService } from '@omne-harness/assets-cordis-contract/cordis'
import { officialPlugin, type OfficialPluginDefinition } from '@omne-harness/plugin-official/cordis'
import { pluginCategory } from '@omne-harness/plugin-host-local/cordis'
import { readManifest } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import { heldOf, listedBy, made, note, noteRoot, serviceOf, settled, world } from './support.ts'

const FAILED = 3 satisfies (typeof import('@deepseek-ai/cordis').FiberState)['FAILED']

const base = async (more: Partial<OfficialPluginDefinition> = {}) =>
  ({
    name: 'thing',
    summary: 'A thing.',
    root: await noteRoot('one', 'two'),
    members: [note('one'), note('two'), made('made')],
    ...more,
  }) satisfies OfficialPluginDefinition

describe('the manifest', () => {
  it('is data in the shape of any plugin, told without running it', async () => {
    const { manifest } = officialPlugin(await base())
    expect(readManifest(JSON.stringify(manifest))).toMatchObject({ kind: 'read', unread: [] })
    expect(manifest.server?.members).toEqual([
      { point: 'note.notes', key: 'one', directory: 'notes/one' },
      { point: 'note.notes', key: 'two', directory: 'notes/two' },
      { point: 'host.items', key: 'made', module: 'dist/cordis.js', export: 'thing' },
    ])
  })

  it('holds the name to the rule of every plugin', async () => {
    const wrong = await base({ name: 'Not A Name' })
    expect(() => officialPlugin(wrong)).toThrow(/the official plugin Not A Name/u)
  })

  it('stands on the official layer as the plugin of its name, with its files', async () => {
    const { ctx } = await world()
    await ctx.plugin(pluginCategory())
    const definition = await base()
    await ctx.plugin(officialPlugin(definition).plugin)
    const official = (ctx.get('assetCategories') as AssetCategoriesService).official()
    if (official === 'unavailable') throw new Error('unavailable')
    const own = official.find(each => each.capability.category === 'plugin')
    expect(own).toMatchObject({ asset: 'official/plugin/thing', capability: { name: 'thing' } })
    const files = await own?.files?.manifest()
    expect(files).toMatchObject({
      ok: {
        entries: [
          { path: 'notes/one/note.txt' },
          { path: 'notes/two/note.txt' },
          { path: 'plugin.json' },
        ],
      },
    })
  })
})

describe('installing and taking back', () => {
  it('puts exactly what the manifest lists, in one step, and takes it back in one step', async () => {
    const { ctx, registry, seen } = await world()
    const definition = await base()
    const fiber = await ctx.plugin(officialPlugin(definition).plugin)
    expect(heldOf(registry(), 'thing')).toEqual(listedBy(definition))
    await fiber.dispose()
    const counts = seen.map(each => heldOf(each, 'thing').length)
    expect(new Set(counts)).toEqual(new Set([0, listedBy(definition).length]))
    expect(heldOf(registry(), 'thing')).toEqual([])
  })

  it('takes the members back before what is inside goes', async () => {
    const { ctx, registry } = await world()
    const left: (readonly string[])[] = []
    const inside = {
      name: 'thing-store',
      apply: (inner: Context) =>
        void inner.effect(() => () => left.push(heldOf(registry(), 'thing'))),
    }
    const fiber = await ctx.plugin(officialPlugin(await base({ inside: [inside] })).plugin)
    await fiber.dispose()
    expect(left).toEqual([[]])
  })

  it('waits for what an item in flight still does before what is inside goes', async () => {
    const { ctx, registry } = await world()
    const order: string[] = []
    let finish: () => void = () => undefined
    const drain = () => new Promise<void>(resolve => void (finish = resolve))
    const inside = {
      name: 'thing-store',
      apply: (inner: Context) => void inner.effect(() => () => order.push('inside gone')),
    }
    const definition = await base({ inside: [inside], members: [made('work', { drain })] })
    const fiber = await ctx.plugin(officialPlugin(definition).plugin)
    const going = fiber.dispose()
    await settled()
    await settled()
    expect(registry().retiring.map(each => each.fiber)).toEqual(['thing-members'])
    order.push('drained')
    finish()
    await going
    expect(order).toEqual(['drained', 'inside gone'])
    expect(heldOf(registry(), 'thing')).toEqual([])
  })

  it('makes an item with a service of a plugin inside', async () => {
    const { ctx, registry } = await world()
    const Store = serviceOf('thingStore')
    const item = made('made', {
      needs: ['thingStore'],
      make: inner => ({ digest: 'made', item: inner.get('thingStore') !== undefined }),
    })
    await ctx.plugin(officialPlugin(await base({ inside: [Store], members: [item] })).plugin)
    const placed = registry().placed.find(each => each.key === 'made')
    expect(placed?.item).toBe(true)
  })

  it('gives its configuration to the plugins inside', async () => {
    const { ctx } = await world()
    const given: unknown[] = []
    const inside = {
      name: 'thing-store',
      apply: (_: Context, config: unknown) => void given.push(config),
    }
    const { plugin } = officialPlugin(await base({ inside: [inside] }))
    await ctx.plugin(plugin, { most: 3 })
    expect(given).toEqual([{ most: 3 }])
  })
})

describe('a member that cannot be put', () => {
  const failing = [
    ['a directory its category refuses', note('empty'), /\(note\.notes, empty\)/u],
    ['a directory that is not there', note('gone'), /gone/u],
    [
      'an item that is not made',
      made('broken', {
        make: () => {
          throw new Error('no store')
        },
      }),
      /\(host\.items, broken\): no store/u,
    ],
    [
      'an item another member holds already',
      made('made', { export: 'again' }),
      /\(host\.items, made\)/u,
    ],
  ] as const

  it.each(failing)('%s: nothing of it stays, and the row names it', async (_, member, named) => {
    const { ctx, registry, seen } = await world()
    let inside = 0
    const store = {
      name: 'thing-store',
      apply: (inner: Context) =>
        void inner.effect(() => {
          inside += 1
          return () => void (inside -= 1)
        }),
    }
    const definition = await base({ inside: [store] })
    const { plugin } = officialPlugin({ ...definition, members: [...definition.members, member] })
    const fiber = ctx.plugin(plugin)
    await expect(fiber.await()).rejects.toThrow(named)
    await settled()
    expect(fiber.state).toBe(FAILED)
    expect([...seen, registry()].flatMap(each => heldOf(each, 'thing'))).toEqual([])
    expect(inside).toBe(0)
  })
})
