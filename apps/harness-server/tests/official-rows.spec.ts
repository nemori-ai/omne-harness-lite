import { Context } from '@deepseek-ai/cordis'
import type { OfficialDeclares, OfficialPlugin } from '@omne-harness/plugin-official/cordis'
import { describe, expect, it, vi } from 'vitest'
import {
  officialGrants,
  officialModelConsumers,
  officialRules,
  officialStorage,
  officialTools,
  officialVisibility,
} from '../src/official-declared.ts'
import { listingAmong, officialRow, withOfficialConfig } from '../src/official-rows.ts'
import { S0_ASSEMBLY_LIFECYCLE_KEY } from '../src/row.ts'
import { rowGrantInstalled } from '../src/rows/authorization/row-grants.ts'
import type { LifecycleHandle } from '../src/types.ts'

const declares: OfficialDeclares = {
  package: '@x/thing',
  actors: [{ component: 'thing', purposes: ['session-create', 'session-input'] }],
}
const plugin = (more: Partial<OfficialPlugin> = {}): OfficialPlugin => ({
  manifest: {
    schema: 'omne-plugin/1',
    name: 'thing',
    summary: 'A thing.',
    server: { members: [{ point: 'x.points', key: 'one', data: null }] },
  } as unknown as OfficialPlugin['manifest'],
  needs: [],
  supplies: ['x.listed'],
  works: false,
  declares,
  plugin: { name: 'thing', apply: () => undefined },
  ...more,
})
const written = (...purposes: readonly ('session-create' | 'session-input' | 'input-fate')[]) => ({
  grants: { thing: purposes },
})

describe('what the component of an official Plugin may do', () => {
  it('is what the plugin asks for and the deployment wrote: neither alone allows anything', () => {
    const of = (listed: object) => officialGrants({ thing: { config: {}, ...listed } })
    expect(of({ declares })).toEqual({ thing: [] })
    expect(of({ ...written('session-input') })).toEqual({})
    expect(of({ declares, ...written('session-input', 'input-fate') })).toEqual({
      thing: ['session-input'],
    })
  })

  it('is of one plugin: two that act as the same component are refused', () => {
    const listed = { config: {}, declares, ...written('session-input') }
    expect(() => officialGrants({ thing: listed, other: listed })).toThrow(/act as thing/u)
    const another: OfficialDeclares = {
      package: '@x/other',
      actors: [{ component: 'other', purposes: ['input-fate'] }],
    }
    const other = { config: {}, declares: another, grants: { other: ['input-fate' as const] } }
    expect(officialGrants({ thing: listed, other })).toEqual({
      thing: ['session-input'],
      other: ['input-fate'],
    })
  })

  it('keeps the plugin from starting while one is not written, and says which', async () => {
    const ctx = new Context()
    const row = officialRow(plugin(), written('session-create'))
    await expect(ctx.plugin(row, {}).await()).rejects.toThrow(
      'the official plugin thing is not granted session-input for thing',
    )
    expect(rowGrantInstalled(ctx, 'thing')).toBe(false)
    await expect(ctx.plugin(officialRow(plugin()), {}).await()).rejects.toThrow(
      'is not granted session-create for thing, session-input for thing',
    )
  })

  it('is revoked when the row goes', async () => {
    const ctx = new Context()
    const fiber = ctx.plugin(officialRow(plugin(), written('session-create', 'session-input')), {})
    await fiber.await()
    expect(rowGrantInstalled(ctx, 'thing')).toBe(true)
    await fiber.dispose()
    expect(rowGrantInstalled(ctx, 'thing')).toBe(false)
  })
})

describe('an official Plugin as a row', () => {
  const granted = written('session-create', 'session-input')
  const running = (works: boolean) => {
    const told: unknown[] = []
    const official = plugin({
      works,
      needs: ['needed'],
      plugin: {
        name: 'thing',
        apply(ctx: Context, config: unknown) {
          told.push(config)
          ctx.effect(() => () => void told.push('gone'), 'thing')
        },
      },
    })
    return { told, row: officialRow(official, granted) }
  }

  it('waits for what the plugin needs, starts it with its configuration, and takes it down with the row', async () => {
    const { told, row } = running(false)
    const ctx = new Context()
    const fiber = ctx.plugin(row, { every: 5 })
    await new Promise(resolve => setImmediate(resolve))
    expect(told).toEqual([])
    ctx.provide('needed', {})
    await vi.waitFor(() => expect(told).toEqual([{ every: 5 }]))
    await fiber.dispose()
    expect(told).toEqual([{ every: 5 }, 'gone'])
    expect(rowGrantInstalled(ctx, 'thing')).toBe(false)
  })

  it('of a plugin that does work is stopped by the assembly with the rows of its phase: settled is said once the plugin is down', async () => {
    const { told, row } = running(true)
    const ctx = new Context()
    const handles: LifecycleHandle[] = []
    ctx.provide(S0_ASSEMBLY_LIFECYCLE_KEY, {
      register: (handle: LifecycleHandle) => void handles.push(handle),
    })
    ctx.provide('needed', {})
    await ctx.plugin(row, { every: 5 }).await()
    expect(told).toEqual([{ every: 5 }])
    expect(handles).toMatchObject([{ row: 'thing', phase: 'composition' }])
    expect(await handles[0]!.stop(1_000)).toEqual({ kind: 'settled' })
    expect(told).toEqual([{ every: 5 }, 'gone'])
  })

  it.each([false, true])(
    'has not come up while the plugin did not, and says why: works %s',
    async works => {
      const ctx = new Context()
      ctx.provide(S0_ASSEMBLY_LIFECYCLE_KEY, { register: () => undefined })
      const apply = async () => {
        await Promise.resolve()
        throw new Error('no ground to stand on')
      }
      const row = officialRow(plugin({ works, plugin: { name: 'thing', apply } }), granted)
      await expect(ctx.plugin(row, {}).await()).rejects.toThrow('no ground to stand on')
    },
  )
})

describe('what the deployment lists', () => {
  it('is told of the rows that are official Plugins, before they run', () => {
    const row = officialRow(plugin(), written('session-create', 'session-input'))
    const listing = listingAmong([row, undefined, { name: 'another row' }])
    expect(listing.keysAt('x.points')).toEqual(['one'])
    expect(listing.keysAt('y.points')).toEqual([])
    expect([listing.supplies('x.listed'), listing.supplies('x.other')]).toEqual([true, false])
  })

  it('has the storage materials each Plugin declares, taken only when they are asked for', async () => {
    const storage = async () => ({ migrations: [] }) as never
    const listed = { thing: { config: {}, declares: { ...declares, storage } } }
    expect(await Promise.all(officialStorage(listed))).toEqual([{ migrations: [] }])
    expect(officialStorage({ thing: { config: {}, declares } })).toEqual([])
  })

  it('gives nothing for a Plugin that says nothing', () => {
    const listed = { thing: { config: {} } }
    expect([
      officialTools(listed),
      officialModelConsumers(listed),
      officialRules(listed),
      officialVisibility(listed),
    ]).toEqual([[], [], [], [['thing', []]]])
  })

  it('takes more configuration for one it lists, and leaves the layer as it is for one it does not', () => {
    const layer = { ops: [{ kind: 'disable', id: 'x' }] }
    expect(withOfficialConfig(layer, 'official-agents', { more: 1 })).toEqual({
      ops: [...layer.ops, { kind: 'replace', id: 'official-agents', config: { more: 1 } }],
    })
    expect(withOfficialConfig(undefined, 'official-agents', {})).toEqual({
      ops: [{ kind: 'replace', id: 'official-agents', config: {} }],
    })
    expect(withOfficialConfig(layer, 'nobody', { more: 1 })).toBe(layer)
  })
})
