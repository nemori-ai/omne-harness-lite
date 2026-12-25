// @module-tag slow
// What a tool of a plugin did not do is a failure of the call, on the release tree (TL-77): in the kind the plugin
// named, before its function runs when the arguments do not fit, and never counted as a fault of the plugin.
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { command, plannedModel } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { plannedSession } from '../drb-resources/mail-tree.ts'

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'shop',
  summary: 'Buys things.',
  server: {
    members: [
      { point: 'tool.entry-sources', key: 'shop__', module: 'tools.js', export: 'tools' },
      {
        point: 'governance.permission-declarations',
        key: 'plugin/shop',
        id: 'shop',
        data: {
          asset: { category: 'plugin', name: 'shop' },
          gates: [
            { id: 'invoke', title: '调用这份插件的工具' },
            { id: 'pay', title: '付钱', description: '每次付钱之前问你。', ceiling: 'ask' },
          ],
        },
      },
    ],
  },
})

const TOOLS = `const none = { type: 'object', properties: {} }
export function tools() {
  return {
    tools: {
      order: {
        summary: 'Puts an item in the basket.',
        params: {
          type: 'object',
          properties: { item: { type: 'string' }, count: { type: 'integer' } },
          required: ['item'],
        },
        effect: 'write',
        run: async input => ({ ran: input }),
      },
      sold: {
        summary: 'Asks for an item that is gone.',
        params: none,
        effect: 'write',
        run: async () => ({ failure: { kind: 'refused', by: 'the shop', words: 'sold out' } }),
      },
      where: {
        summary: 'Says where it is called.',
        params: none,
        effect: 'read',
        run: async (_input, { session }) => ({ session }),
      },
      pay: {
        summary: 'Pays the basket.',
        params: none,
        effect: 'write',
        gate: 'pay',
        run: async () => ({ paid: true }),
      },
    },
  }
}
`

/** More than the failures in a row that stop a plugin. */
const MANY = 11

describe('what a tool of a plugin did not do', () => {
  it(
    'fails the call in the words of its kind and leaves the plugin in service; arguments that do not fit never reach it; a gate under a ceiling asks in a session that skips asking',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exit = await onReleaseTree(
        { script: plannedModel, permission: 'bypass-permissions' },
        async tree => {
          const tenant = tenantOf(savedTenant(tree.home))
          const files = { 'plugin.json': MANIFEST, 'tools.js': TOOLS }
          const made = await uploadPlugin(tree.clients.assets, tenant, 'shop', files)
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
          const standing = () =>
            (tree.scope.get(pluginServerKey) as PluginServerService)
              .states(savedTenant(tree.home))
              ?.get('shop')?.kind
          await pollUntil('shop to load', standing, kind => kind === 'loaded')
          const run = (tool: string, input: object = {}) =>
            command(
              'Tools',
              'execute',
              { name: `shop__${tool}`, command: 'run', arguments: input },
              'test call',
            )
          const { session, send, ended, step, settled } = await plannedSession(tree)

          const unfit = await settled(step(run('order', { count: 'two' })))
          expect(unfit).toContain('shop__order run did not run: 2 things to correct.')
          expect(unfit).toContain('item: it is missing; it takes text in quotes.')
          expect(unfit).toContain('count: it takes a whole number; you gave "two".')
          expect(unfit).not.toContain('"ran"')

          const sold = await settled(step(...Array.from({ length: MANY }, () => run('sold'))))
          expect(sold).toContain(
            'the shop, as the plugin "shop" tells, refused it. Its words: sold out.',
          )
          expect(sold).not.toContain('done shop__sold')
          expect(standing()).toBe('loaded')

          expect(await settled(step(run('where')))).toContain(JSON.stringify({ session }))

          await send([run('pay')])
          const card = await pendingCard(tree, session, 'the call of pay')
          expect(card.question).toMatchObject({
            kind: 'release',
            target: { tool: 'shop__pay', command: 'run' },
            gateTitle: '付钱',
          })
          await answerCard(tree, card, ['--option', 'allow-once'], 'allow-pay')
          expect(await settled(ended())).toContain('{"paid":true}')
        },
      )
      expect(exit).toBe(0)
    },
  )
})
