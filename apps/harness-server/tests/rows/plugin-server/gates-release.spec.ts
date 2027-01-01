// @module-tag slow
// The tools of one plugin under gates of their own, on the release tree (C1970a, C1970b).
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { inForce } from '../../support/gate-in-force.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { plannedSession } from '../drb-resources/mail-tree.ts'
import { command, type PlannedCall, plannedModel } from '../../support/planned-model.ts'

const DECLARED = {
  point: 'governance.permission-declarations',
  key: 'plugin/office',
  id: 'office',
  data: {
    asset: { category: 'plugin', name: 'office' },
    gates: [
      { id: 'invoke', title: '调用这份插件的工具' },
      { id: 'send', title: '发通知', description: '每次发通知之前问你。', default: 'auto' },
    ],
  },
}

const manifest = (members: readonly object[]) =>
  JSON.stringify({
    schema: 1,
    name: 'office',
    summary: 'Reads the agenda and sends notices.',
    server: { needs: ['storage'], members },
  })
const SOURCE = { point: 'tool.entry-sources', key: 'office__', module: 'tools.js', export: 'tools' }

const TOOLS = `export function tools() {
  return {
    tools: {
      agenda: {
        summary: 'Reads the agenda of a day.',
        params: { type: 'object', properties: { day: { type: 'string' } }, required: ['day'] },
        effect: 'read',
        run: async input => ({ day: input.day, items: ['standup'] }),
      },
      notify: {
        summary: 'Sends a notice to the team.',
        params: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
        effect: 'write',
        gate: 'send',
        run: async input => ({ sent: input.text }),
      },
    },
  }
}
`

const OFFICE = { kind: 'asset', category: 'plugin', name: 'office' } as const
const OPTIONS = { script: toolCallsByRequest(() => []), permission: 'auto_permission' }

/** The permissions of office as the person reads them: item, title and default, in the order listed. */
async function permissionsOf(tree: ReleaseTree) {
  const tenant = tenantOf(savedTenant(tree.home))
  const listed = await tree.clients.assets['list-settings']({
    tenant,
    scope: { kind: 'asset', asset: { category: 'plugin', name: 'office' } },
    after: null,
    limit: 50,
  })
  // While a new version's basis is read, the listing answers basis-unavailable for a moment.
  if (listed.outcome === 'basis-unavailable') return []
  if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
  return listed.body.items.flatMap(item =>
    inForce(item)
      ? [{ item: item.item, title: item.declaration.title, default: item.default }]
      : [],
  )
}

async function published(
  tree: ReleaseTree,
  operation: string,
  members: readonly object[],
  tools = TOOLS,
) {
  const tenant = tenantOf(savedTenant(tree.home))
  const files = { 'plugin.json': manifest(members), 'tools.js': tools }
  const made = await uploadPlugin(tree.clients.assets, tenant, 'office', files, operation)
  expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
  return tenant
}

describe('the tools of one plugin under gates of their own, on the release tree', () => {
  it(
    'a gate the plugin declares for its tools is a permission of the plugin: titled as declared, asked by default whatever the plugin writes, and gone when the declaration goes',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const exit = await onReleaseTree(OPTIONS, async tree => {
        const tenant = await published(tree, 'up-office-1', [DECLARED, SOURCE])
        const both = [
          { item: 'invoke', title: '调用这份插件的工具', default: 'ask' },
          { item: 'send', title: '发通知', default: 'ask' },
        ]
        const adopted = await settled(
          tree,
          'the gates of office to be adopted',
          () => permissionsOf(tree),
          found => found.length >= 1,
        )
        expect(adopted).toEqual(both)

        const invoke = await tree.clients.assets['describe-setting']({
          tenant,
          owner: OFFICE,
          item: 'invoke',
        })
        if (invoke.outcome !== 'succeeded') throw new Error(JSON.stringify(invoke))
        const set = await tree.clients.assets['set-setting']({
          tenant,
          owner: OFFICE,
          item: 'invoke',
          operation: 'office-invoke-auto',
          expectedRevision: invoke.body.item.revision,
          value: { kind: 'permission', pick: 'auto' },
        })
        expect(set).toMatchObject({ outcome: 'succeeded' })

        const plain = TOOLS.replace("        gate: 'send',\n", '')
        await published(tree, 'up-office-2', [SOURCE], plain)
        const left = await settled(
          tree,
          'the gate send to go with its declaration',
          () => permissionsOf(tree),
          found => found.length === 1,
        )
        expect(left).toEqual([both[0]])
        const kept = await tree.clients.assets['describe-setting']({
          tenant,
          owner: OFFICE,
          item: 'invoke',
        })
        expect(kept).toMatchObject({ outcome: 'succeeded', body: { item: { own: 'auto' } } })
      })
      expect(exit).toBe(0)
    },
  )

  it(
    'each tool is asked by its own gate: one set to auto runs, one left to ask brings a card titled as declared, a session allowance covers that gate alone, a denied gate runs nothing; a tool that names a gate the plugin does not declare does not load',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const exit = await onReleaseTree(
        { script: plannedModel, permission: 'auto_permission' },
        async tree => {
          const tenant = await published(tree, 'up-office-1', [DECLARED, SOURCE])
          await settled(
            tree,
            'the gates of office to be adopted',
            () => permissionsOf(tree),
            found => found.length === 2,
          )
          const pick = async (item: string, value: 'deny' | 'ask' | 'auto') => {
            const read = await tree.clients.assets['describe-setting']({
              tenant,
              owner: OFFICE,
              item,
            })
            if (read.outcome !== 'succeeded') throw new Error(JSON.stringify(read))
            const written = await tree.clients.assets['set-setting']({
              tenant,
              owner: OFFICE,
              item,
              operation: `office-${item}-${value}-${read.body.item.revision}`,
              expectedRevision: read.body.item.revision,
              value: { kind: 'permission', pick: value },
            })
            expect(written, `${item} ${value}`).toMatchObject({ outcome: 'succeeded' })
          }
          const run = (tool: string, input: object): PlannedCall =>
            command(
              'Tools',
              'execute',
              { name: `office__${tool}`, command: 'run', arguments: input },
              'test call',
            )
          await pick('invoke', 'auto')
          const planned = await plannedSession(tree)
          const { session, send } = planned
          // A call a slow machine has not finished yet is followed to its end.
          const step = (call: PlannedCall) => planned.settled(planned.step(call))
          const ended = () => planned.settled(planned.ended())

          expect(await step(run('agenda', { day: 'mon' }))).toContain('"items":["standup"]')

          await send([run('notify', { text: 'one' })])
          const card = await pendingCard(tree, session, 'the call of notify')
          expect(card.question).toMatchObject({
            kind: 'release',
            target: { tool: 'office__notify', command: 'run' },
            gateTitle: '发通知',
          })
          await answerCard(tree, card, ['--option', 'allow-session'], 'allow-notify')
          expect(await ended()).toContain('{"sent":"one"}')
          expect(await step(run('notify', { text: 'two' }))).toContain('{"sent":"two"}')

          await pick('invoke', 'ask')
          await send([run('agenda', { day: 'tue' })])
          const other = await pendingCard(tree, session, 'the call of agenda')
          expect(other.question).toMatchObject({
            kind: 'release',
            target: { tool: 'office__agenda' },
            gateTitle: '调用这份插件的工具',
          })
          await answerCard(tree, other, ['--option', 'allow-once'], 'allow-agenda')
          expect(await ended()).toContain('"day":"tue"')

          await pick('send', 'deny')
          expect(await step(run('notify', { text: 'three' }))).toContain(
            'did not run: a rule or a prohibition does not allow it',
          )

          const stray = manifest([{ ...SOURCE, key: 'stray__' }]).replace('"office"', '"stray"')
          const made = await uploadPlugin(tree.clients.assets, tenant, 'stray', {
            'plugin.json': stray,
            'tools.js': TOOLS,
          })
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
          const states = () =>
            (tree.scope.get(pluginServerKey) as PluginServerService).states(savedTenant(tree.home))
          const failed = await pollUntil(
            'stray to fail to load',
            () => states()?.get('stray'),
            state => state?.kind === 'failed',
          )
          expect(failed?.kind === 'failed' ? failed.reason : '').toContain(
            'stray__notify: gate "send" is not one the plugin declares at governance.permission-declarations; declare it there, or leave gate out',
          )
        },
      )
      expect(exit).toBe(0)
    },
  )
})
