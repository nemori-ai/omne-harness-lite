import { Context } from '@deepseek-ai/cordis'
import type { OfficialDeclares, OfficialPlugin } from '@omne-harness/plugin-official/cordis'
import { describe, expect, it } from 'vitest'
import {
  officialGrants,
  officialModelConsumers,
  officialRules,
  officialStorage,
  officialTools,
  officialVisibility,
} from '../src/official-declared.ts'
import { listingAmong, officialRow, withOfficialConfig } from '../src/official-rows.ts'
import { rowGrantInstalled } from '../src/rows/authorization/row-grants.ts'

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
  })

  it('keeps the plugin from starting while one is not written, and says which', async () => {
    const ctx = new Context()
    const row = officialRow(plugin(), written('session-create'))
    await expect(ctx.plugin(row, {}).await()).rejects.toThrow(
      'the official plugin thing is not granted session-input for thing',
    )
    expect(rowGrantInstalled(ctx, 'thing')).toBe(false)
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
