import { mkdir, writeFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { AssetCategoriesService } from '@omne-harness/assets-cordis-contract/cordis'
import {
  officialPlugin,
  type OfficialItem,
  type OfficialPluginDefinition,
} from '@omne-harness/plugin-official/cordis'
import { pluginCategory } from '@omne-harness/plugin-host-local/cordis'
import { readManifest } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import { held, listedBy, made, note, noteRoot, serviceOf, settled, world } from './support.ts'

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

  it('writes the id, rank and title of a member that has them', async () => {
    const more = { id: 'a', rank: 2, title: 'Made' }
    const { manifest } = officialPlugin(await base({ members: [made('made', more)] }))
    expect(manifest.server?.members).toMatchObject([{ key: 'made', ...more }])
  })

  it('holds the name to the rule of every plugin', async () => {
    const wrong = await base({ name: 'Not A Name' })
    expect(() => officialPlugin(wrong)).toThrow(/the official plugin Not A Name/u)
  })

  it('stands on the official layer as the plugin of its name, with its files', async () => {
    const { ctx } = await world()
    await ctx.plugin(pluginCategory())
    const definition = await base()
    await mkdir(new URL('notes/one/deep/', definition.root))
    await writeFile(new URL('notes/one/deep/b.txt', definition.root), 'deep')
    await ctx.plugin(officialPlugin(definition).plugin)
    const official = (ctx.get('assetCategories') as AssetCategoriesService).official()
    if (official === 'unavailable') throw new Error('unavailable')
    const own = official.find(each => each.capability.category === 'plugin')
    expect(own).toMatchObject({ asset: 'official/plugin/thing', capability: { name: 'thing' } })
    const files = await own?.files?.manifest()
    expect(files).toMatchObject({
      ok: {
        entries: [
          { path: 'notes/one/deep/b.txt' },
          { path: 'notes/one/note.txt' },
          { path: 'notes/two/note.txt' },
          { path: 'plugin.json' },
        ],
      },
    })
    const listed = files !== undefined && 'ok' in files ? files.ok.entries : []
    const [, one, two] = listed
    const text = async (path: string, digest: string) => {
      const read = await own!.files!.open(path, digest)
      return 'ok' in read ? new TextDecoder().decode(read.ok) : read.failure
    }
    expect(await text(one!.path, one!.digest)).toBe('one')
    expect(await text(one!.path, two!.digest)).toBe('entry-not-found')
    expect(await text('notes/gone.txt', one!.digest)).toBe('entry-not-found')
  })
})

describe('installing and taking back', () => {
  it('puts exactly what the manifest lists, in one step, and takes it back in one step', async () => {
    const { ctx, registry, seen } = await world()
    const definition = await base()
    const fiber = await ctx.plugin(officialPlugin(definition).plugin)
    expect(held(registry())).toEqual(listedBy(definition))
    await fiber.dispose()
    const counts = seen.map(each => held(each).length)
    expect(new Set(counts)).toEqual(new Set([0, listedBy(definition).length]))
    expect(held(registry())).toEqual([])
  })

  it('an item a plugin inside puts by itself shows as one the manifest does not list', async () => {
    const { ctx, registry } = await world()
    const inside = {
      name: 'quite-another-name',
      apply: (inner: Context) =>
        inner.dynamis.put([
          { point: 'host.items', key: 'hidden', id: '', rank: 0, scope: [], digest: 'h', item: 1 },
        ]),
    }
    const definition = await base({ inside: [inside] })
    await ctx.plugin(officialPlugin(definition).plugin)
    expect(held(registry())).toEqual([...listedBy(definition), 'host.items/hidden'].sort())
  })

  it('takes the members back before what is inside goes', async () => {
    const { ctx, registry } = await world()
    const left: (readonly string[])[] = []
    const inside = {
      name: 'thing-store',
      apply: (inner: Context) => void inner.effect(() => () => left.push(held(registry()))),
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
    expect(held(registry())).toEqual([])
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

  it('puts no member before what is inside stands', async () => {
    const { ctx, registry } = await world()
    const seen: (readonly string[])[] = []
    const inside = {
      name: 'thing-store',
      apply: async () => {
        await settled()
        seen.push(held(registry()))
      },
    }
    const definition = await base({ inside: [inside] })
    await ctx.plugin(officialPlugin(definition).plugin)
    expect([seen, held(registry())]).toEqual([[[]], listedBy(definition)])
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

  it('has the shape of its configuration when it gives one, and none otherwise', async () => {
    const Config = ((given: unknown) => given) as unknown as NonNullable<
      OfficialPluginDefinition['Config']
    >
    expect(officialPlugin(await base({ Config })).plugin.Config).toBe(Config)
    expect('Config' in officialPlugin(await base()).plugin).toBe(false)
  })
})

describe('a member put through the service of its point', () => {
  const through = (key: string, give?: (given: unknown) => void): OfficialItem => ({
    point: 'host.items',
    key,
    module: 'dist/cordis.js',
    export: 'thing',
    put(ctx, config) {
      give?.(config)
      const item = { point: 'host.items', key, id: '', rank: 0, scope: [], digest: key, item: key }
      ctx.dynamis.put([item])
    },
  })

  it('shows and goes with the others, and is given the configuration', async () => {
    const { ctx, registry, seen } = await world()
    const given: unknown[] = []
    const definition = await base({
      members: [note('one'), made('made'), through('put', config => given.push(config))],
    })
    const fiber = await ctx.plugin(officialPlugin(definition).plugin, { most: 3 })
    expect(held(registry())).toEqual(listedBy(definition))
    expect(given).toEqual([{ most: 3 }])
    await fiber.dispose()
    const counts = new Set(seen.map(each => held(each).length))
    expect(counts).toEqual(new Set([0, listedBy(definition).length]))
  })
})

describe('what is read before it runs', () => {
  const tool = {
    name: 'Thing',
    point: 'tool.tools',
    package: '@x/tools',
    export: 'thing',
    capabilities: [],
    construction: {},
  }
  const declares = { package: '@x/thing', tools: [tool] }

  it('refuses to declare a tool it puts none for', async () => {
    const bare = await base({ declares })
    expect(() => officialPlugin(bare)).toThrow(/declares the tool Thing and puts none/u)
    const near = [made('Thing'), made('Other', { point: 'tool.tools' })]
    const other = await base({ declares, members: near })
    expect(() => officialPlugin(other)).toThrow(/declares the tool Thing and puts none/u)
    const members = [...near, made('Thing', { point: 'tool.tools' })]
    expect(officialPlugin(await base({ declares, members })).declares).toBe(declares)
    const without = { package: '@x/thing' }
    expect(officialPlugin(await base({ declares: without })).declares).toBe(without)
  })

  it('refuses an interface over a protocol it does not serve', async () => {
    const ui = { module: '@x/thing-ui', protocol: 'thing/v1', point: 'access.protocols' }
    const bare = await base({ ui })
    expect(() => officialPlugin(bare)).toThrow(/an interface over thing\/v1 and serves none/u)
    const near = [made('thing/v1'), made('other/v1', { point: 'access.protocols' })]
    const other = await base({ ui, members: near })
    expect(() => officialPlugin(other)).toThrow(/an interface over thing\/v1 and serves none/u)
    const members = [...near, made('thing/v1', { point: 'access.protocols' })]
    expect(officialPlugin(await base({ ui, members })).manifest.name).toBe('thing')
  })

  it('tells which needs its members answer, and whether it has work of its own to end', async () => {
    const supplying = made('list', { supplies: ['x.listed', 'x.others'] })
    const plain = officialPlugin(await base())
    expect([plain.supplies, plain.works, 'declares' in plain]).toEqual([[], false, false])
    const busy = officialPlugin(
      await base({ members: [supplying, note('one')], inside: [serviceOf('thingStore')] }),
    )
    expect([busy.supplies, busy.works]).toEqual([['x.listed', 'x.others'], true])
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

  it('one that cannot be put once what it needs came later: nothing of it stays, inside neither', async () => {
    const { ctx, registry } = await world()
    let inside = 0
    const store = {
      name: 'thing-store',
      apply: (inner: Context) =>
        void inner.effect(() => {
          inside += 1
          return () => void (inside -= 1)
        }),
    }
    const late = made('late', {
      needs: ['lateService'],
      make: () => {
        throw new Error('no store')
      },
    })
    const definition = await base({ inside: [store], members: [note('one'), late] })
    await ctx.plugin(officialPlugin(definition).plugin)
    expect([held(registry()), inside]).toEqual([[], 1])
    await ctx.plugin(serviceOf('lateService'))
    await settled()
    await settled()
    expect([held(registry()), inside]).toEqual([[], 0])
  })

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
    expect([...seen, registry()].flatMap(each => held(each))).toEqual([])
    expect(inside).toBe(0)
  })
})
