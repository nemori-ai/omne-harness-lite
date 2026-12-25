// @module-tag slow
// PL-I47, PL-I49: a member on a point another plugin declares, marked optional, waits or is left out alone; the rest of its plugin stays in effect.
import type { Registry } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { Kept } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { savedTenant } from '../../r9/support.ts'
import { inWorkspace, points } from '../../self-extension/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { pollUntil, type ReleaseTree } from '../../support/release-tree.ts'

const POINT = 'board.cards'
const TOOLS_POINT = 'tool.entry-sources'
const rules = {
  name: POINT,
  title: '卡片',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of a card',
  keyShape: {
    kind: 'pattern',
    pattern: '^[a-z][a-z0-9-]*$',
    says: 'lower-case letters, digits and -',
  },
  gives: 'nothing: an item is data',
  item: {
    kind: 'data',
    fields: { title: 'string' },
    shape: { kind: 'object', fields: { title: { shape: { kind: 'text' } } } },
  },
  trial: 'Publish a member on this point.',
  example: JSON.stringify({ point: POINT, key: 'weather', data: { title: 'Weather' } }),
  resolve: 'conflict',
  binding: 'run',
  onError: 'a card that cannot be read is skipped',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary: 'Cards a board shows.',
}
const manifest = (name: string, server: object) =>
  JSON.stringify({ schema: 1, name, summary: `The plugin ${name}.`, server })
const BOARD = manifest('board', {
  members: [{ point: 'dynamis.points', key: POINT, data: rules }],
})
const stricter = {
  ...rules,
  item: {
    kind: 'data',
    fields: { title: 'string', colour: 'string' },
    shape: {
      kind: 'object',
      fields: { title: { shape: { kind: 'text' } }, colour: { shape: { kind: 'text' } } },
    },
  },
  example: JSON.stringify({
    point: POINT,
    key: 'weather',
    data: { title: 'Weather', colour: 'blue' },
  }),
}
const STRICT_BOARD = manifest('board', {
  members: [{ point: 'dynamis.points', key: POINT, data: stricter }],
})
const LIFE = manifest('life', {
  members: [
    { point: TOOLS_POINT, key: 'life__', module: 'tools.js', export: 'tools' },
    { point: POINT, key: 'weather', data: { title: 'Weather' }, optional: true },
  ],
})
const TOOLS = `export function tools() {
  return {
    tools: {
      weather: {
        summary: 'Says the weather.',
        params: { type: 'object', properties: {} },
        effect: 'read',
        run: async () => ({ content: [{ type: 'text', text: 'sunny' }] }),
      },
    },
  }
}
`

const textOf = (who: TenantId): string => {
  const text = tenantCodec.encode(who)
  if (!text.ok) throw new Error('the tenant has no text')
  return text.value
}
/** The point as a generation names it: with the rules it has. */
const AS_NOW = expect.stringMatching(/^[a-z.]+@[0-9a-f]{16}$/u)
const registryOf = (tree: ReleaseTree): Registry =>
  (tree.scope.get(dynamisKey) as DynamisService).registry()
const statesOf = (tree: ReleaseTree, who: TenantId): ReadonlyMap<string, Kept> =>
  (tree.scope.get(pluginServerKey) as PluginServerService).states(textOf(who)) ?? new Map()
const placedAt = (registry: Registry, point: string, key: string) =>
  registry.placed.some(placed => placed.point === point && placed.key === key)

describe('an optional member on a point another plugin declares, on the release tree', () => {
  it(
    'without the plugin that declares the point the rest is in effect; it comes and goes with that plugin, is judged again when its rules change, and the rest never leaves',
    { tags: ['slow'], timeout: 360_000 },
    async () => {
      await inWorkspace(async (_ask, tree) => {
        const alice = tenantOf(savedTenant(tree.home))
        const { assets } = tree.clients
        const up = (name: string, files: Record<string, string>) =>
          uploadPlugin(assets, alice, name, files, `up-${name}`)
        const standings = async () => {
          const told = await assets['describe-asset']({
            tenant: alice,
            category: 'plugin',
            name: 'life',
          })
          if (told.outcome !== 'succeeded') throw new Error(JSON.stringify(told))
          return (told.body.effect?.places ?? []).map(place => [place.point, place.standing])
        }

        expect((await up('life', { 'plugin.json': LIFE, 'tools.js': TOOLS })).outcome).toBe(
          'succeeded',
        )
        const alone = await pollUntil(
          'life to be loaded without board',
          () => statesOf(tree, alice).get('life'),
          state => state?.kind === 'loaded',
        )
        expect(alone).toEqual({ kind: 'loaded', version: alone?.version, present: [] })
        expect(placedAt(registryOf(tree), TOOLS_POINT, 'life__')).toBe(true)
        expect(placedAt(registryOf(tree), POINT, 'weather')).toBe(false)
        expect(await standings()).toEqual([
          [TOOLS_POINT, 'in effect'],
          [POINT, 'waiting'],
        ])

        const missed: string[] = []
        const stop = tree.scope.on('dynamis-cordis/changed', (registry: Registry) => {
          if (!placedAt(registry, TOOLS_POINT, 'life__'))
            missed.push(String(registry.placed.length))
        })
        const board = await up('board', { 'plugin.json': BOARD })
        if (board.outcome !== 'succeeded') throw new Error(JSON.stringify(board))
        await pollUntil(
          'the card of life to be put on the point of board',
          () => [placedAt(registryOf(tree), POINT, 'weather'), statesOf(tree, alice).get('life')],
          ([put, life]) => put === true && (life as Kept | undefined)?.kind === 'loaded',
        )
        expect(statesOf(tree, alice).get('life')).toMatchObject({ present: [AS_NOW] })
        expect(await standings()).toEqual([
          [TOOLS_POINT, 'in effect'],
          [POINT, 'in effect'],
        ])

        const holding = board.body.holding
        const enabled = (on: boolean, op: string) =>
          assets['set-asset-enabled']({ tenant: alice, operation: op, holding, enabled: on })
        expect((await enabled(false, 'board-off')).outcome).toBe('succeeded')
        await pollUntil(
          'life to be loaded again without its card',
          () => statesOf(tree, alice).get('life'),
          state => state?.kind === 'loaded' && state.present?.length === 0,
        )
        expect(placedAt(registryOf(tree), POINT, 'weather')).toBe(false)
        expect(await standings()).toEqual([
          [TOOLS_POINT, 'in effect'],
          [POINT, 'waiting'],
        ])
        expect((await enabled(true, 'board-on')).outcome).toBe('succeeded')
        await pollUntil(
          'the card of life to be back',
          () => placedAt(registryOf(tree), POINT, 'weather'),
          put => put,
        )

        const strict = await uploadPlugin(
          assets,
          alice,
          'board',
          { 'plugin.json': STRICT_BOARD },
          'up-board-strict',
        )
        expect(strict.outcome, JSON.stringify(strict)).toBe('succeeded')
        const judged = await pollUntil(
          'the card of life to be judged by the new rules',
          () => statesOf(tree, alice).get('life'),
          state => state?.kind === 'loaded' && state.aside !== undefined,
        )
        expect(judged).toMatchObject({ aside: [{ point: POINT, key: 'weather', id: '' }] })
        expect(placedAt(registryOf(tree), POINT, 'weather')).toBe(false)
        expect(await standings()).toEqual([
          [TOOLS_POINT, 'in effect'],
          [POINT, 'not in effect'],
        ])
        stop()
        expect(missed).toEqual([])
        expect(placedAt(registryOf(tree), TOOLS_POINT, 'life__')).toBe(true)
      })
    },
  )

  it(
    'the plugin that declares the point does not take the member: only the member is left out, with why, and the rest never leaves',
    { tags: ['slow'], timeout: 360_000 },
    async () => {
      await inWorkspace(async (ask, tree) => {
        const alice = tenantOf(savedTenant(tree.home))
        const { assets } = tree.clients
        const up = (name: string, files: Record<string, string>) =>
          uploadPlugin(assets, alice, name, files, `up-${name}`)
        expect((await up('life', { 'plugin.json': LIFE, 'tools.js': TOOLS })).outcome).toBe(
          'succeeded',
        )
        expect(await ask([points('show', { name: TOOLS_POINT })])).not.toContain('\noptional:')
        await pollUntil(
          'life to be loaded without board',
          () => statesOf(tree, alice).get('life'),
          state => state?.kind === 'loaded',
        )
        const missed: string[] = []
        const stop = tree.scope.on('dynamis-cordis/changed', (registry: Registry) => {
          if (!placedAt(registry, TOOLS_POINT, 'life__'))
            missed.push(String(registry.placed.length))
        })
        expect((await up('board', { 'plugin.json': STRICT_BOARD })).outcome).toBe('succeeded')
        const life = await pollUntil(
          'life to be loaded with its card set aside',
          () => statesOf(tree, alice).get('life'),
          state => state?.kind === 'loaded' && state.present?.length === 1,
        )
        expect(life).toMatchObject({
          kind: 'loaded',
          present: [AS_NOW],
          aside: [{ point: POINT, key: 'weather', id: '' }],
        })
        stop()
        expect(missed).toEqual([])
        expect(placedAt(registryOf(tree), TOOLS_POINT, 'life__')).toBe(true)
        expect(placedAt(registryOf(tree), POINT, 'weather')).toBe(false)
        expect(await ask([points('show', { name: POINT })])).toContain(
          '\noptional: another plugin declares this point.',
        )
        const told = await assets['describe-asset']({
          tenant: alice,
          category: 'plugin',
          name: 'life',
        })
        if (told.outcome !== 'succeeded') throw new Error(JSON.stringify(told))
        expect(
          (told.body.effect?.places ?? []).map(place => [place.point, place.standing]),
        ).toEqual([
          [TOOLS_POINT, 'in effect'],
          [POINT, 'not in effect'],
        ])
      })
    },
  )
})
