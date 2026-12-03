// @module-tag slow
// The tools of one plugin under gates of their own, on the release tree (C1970a, C1970b).
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest, type ReleaseTree } from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'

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
    server: { members },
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
  if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
  return listed.body.items.flatMap(item =>
    item.kind === 'permission'
      ? [{ item: item.item, title: item.declaration.title, default: item.default }]
      : [],
  )
}

async function published(tree: ReleaseTree, members: readonly object[], tools = TOOLS) {
  const tenant = tenantOf(savedTenant(tree.home))
  const made = await uploadPlugin(tree.clients.assets, tenant, 'office', {
    'plugin.json': manifest(members),
    'tools.js': tools,
  })
  expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
  return tenant
}

describe('the tools of one plugin under gates of their own, on the release tree', () => {
  it(
    'a gate the plugin declares for its tools is a permission of the plugin: titled as declared, asked by default whatever the plugin writes, and gone when the declaration goes',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const exit = await onReleaseTree(OPTIONS, async tree => {
        const tenant = await published(tree, [DECLARED, SOURCE])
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
        await published(tree, [SOURCE], plain)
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
})
