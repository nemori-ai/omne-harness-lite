// @module-tag slow
// The tools a plugin's code gives, where a person looks for tools and on the page of the plugin, on the release tree (#2581).
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'office',
  summary: 'Reads the agenda and sends notices.',
  server: {
    members: [
      {
        point: 'governance.permission-declarations',
        key: 'plugin/office',
        id: 'office',
        data: {
          asset: { category: 'plugin', name: 'office' },
          gates: [{ id: 'invoke' }, { id: 'send', title: '发通知' }],
        },
      },
      { point: 'tool.entry-sources', key: 'office__', module: 'tools.js', export: 'tools' },
    ],
  },
})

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

describe('the tools a plugin gives, among the tools and on the page of the plugin', () => {
  it(
    'each is a row of the tools that names the plugin, reads as a tool with what it takes, and the plugin tells which tools its member gives',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const exit = await onReleaseTree(
        { script: toolCallsByRequest(() => []), permission: 'auto_permission' },
        async tree => {
          const { assets } = tree.clients
          const tenant = tenantOf(savedTenant(tree.home))
          const files = { 'plugin.json': MANIFEST, 'tools.js': TOOLS }
          const made = await uploadPlugin(assets, tenant, 'office', files, 'up-office-tools')
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')

          const rows = await settled(
            tree,
            'the tools of office among the tools',
            async () => {
              const all = []
              let after: string | null = null
              do {
                const listed = await assets['list-assets']({
                  tenant,
                  category: 'tool',
                  after,
                  limit: 100,
                })
                if (listed.outcome !== 'succeeded') return []
                all.push(...listed.body.items)
                after = listed.body.next
              } while (after !== null)
              return all.filter(item => item.name.startsWith('office__'))
            },
            found => found.length === 2,
          )
          expect(rows.map(({ name, from, enabled }) => ({ name, from, enabled }))).toEqual([
            { name: 'office__agenda', from: 'plugin:office', enabled: true },
            { name: 'office__notify', from: 'plugin:office', enabled: true },
          ])
          expect(rows[0]?.summary).toMatchObject({
            title: 'office__agenda',
            description: 'Reads the agenda of a day.',
          })

          const read = await assets['describe-asset']({
            tenant,
            category: 'tool',
            name: 'office__notify',
          })
          expect(read).toMatchObject({
            outcome: 'succeeded',
            body: {
              item: { from: 'plugin:office' },
              standing: { kind: 'selected' },
              content: { kind: 'data' },
            },
          })
          const portrait = await assets['describe-asset-portrait']({
            tenant,
            category: 'tool',
            name: 'office__agenda',
          })
          expect(portrait.outcome).toBe('succeeded')
          expect(JSON.stringify(portrait)).toContain('Reads the agenda of a day.')

          const plugin = await assets['describe-asset']({
            tenant,
            category: 'plugin',
            name: 'office',
          })
          if (plugin.outcome !== 'succeeded') throw new Error(JSON.stringify(plugin))
          const place = plugin.body.effect?.places.find(each => each.point === 'tool.entry-sources')
          expect(place?.gives).toEqual([
            {
              category: 'tool',
              categoryTitle: expect.any(String) as string,
              name: 'office__agenda',
              says: 'Reads the agenda of a day.',
            },
            {
              category: 'tool',
              categoryTitle: expect.any(String) as string,
              name: 'office__notify',
              says: 'Sends a notice to the team.',
            },
          ])
        },
      )
      expect(exit).toBe(0)
    },
  )
})
