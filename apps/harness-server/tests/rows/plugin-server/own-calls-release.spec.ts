// @module-tag slow
// A plugin reads the calls of its own tools in the session it is called in, on the release tree, with nothing for a person to
// allow; it finds no call of another plugin there.
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'
import { settled } from '../../support/tools-flow.ts'
import { command, plannedModel } from '../../support/planned-model.ts'
import { plannedSession } from '../drb-resources/mail-tree.ts'

const filesOf = (name: string) => ({
  'plugin.json': JSON.stringify({
    schema: 1,
    name,
    summary: 'Keeps notes.',
    server: {
      needs: ['own-calls'],
      members: [
        { point: 'tool.entry-sources', key: `${name}__`, module: 'code.js', export: 'tools' },
      ],
    },
  }),
  'code.js': `export const tools = () => ({
  tools: {
    say: {
      summary: 'Says a word.', effect: 'read',
      params: { type: 'object', properties: { word: { type: 'string' } } },
      run: async ({ word }) => ({ said: word }),
    },
    before: {
      summary: 'Lists what was said before.', effect: 'read', params: { type: 'object', properties: {} },
      run: async (_, { ports }) => ports['own-calls'].recent({ most: 3 }),
    },
  },
})
`,
})

const run = (tool: string, input: object) =>
  command('Tools', 'execute', { name: tool, command: 'run', arguments: input }, 'test')

async function letRun(tree: ReleaseTree, name: string) {
  const tenant = tenantOf(savedTenant(tree.home))
  const owner = { kind: 'asset', category: 'plugin', name } as const
  const made = await uploadPlugin(tree.clients.assets, tenant, name, filesOf(name))
  expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
  const read = await settled(
    tree,
    `the gate of ${name} to be adopted`,
    () => tree.clients.assets['describe-setting']({ tenant, owner, item: 'invoke' }),
    answer => answer.outcome === 'succeeded' && answer.body.item.undeclared !== true,
  )
  if (read.outcome !== 'succeeded') throw new Error('no gate')
  expect(JSON.stringify(read.body.item), 'runs without asking').toMatch(/"effective":[^]*"auto"/u)
}

it(
  'a plugin finds the calls of its own tools, and none of another plugin, with nothing to allow',
  { timeout: 600_000 },
  async () => {
    const exit = await onReleaseTree(
      { script: plannedModel, permission: 'auto_permission' },
      async tree => {
        await letRun(tree, 'errands')
        await letRun(tree, 'diary')
        const planned = await plannedSession(tree)
        const step = (call: ReturnType<typeof run>) => planned.settled(planned.step(call))
        await step(run('diary__say', { word: 'a secret' }))
        await step(run('errands__say', { word: 'milk' }))
        await step(run('errands__say', { word: 'bread' }))
        const told = await step(run('errands__before', {}))
        expect(told).not.toContain('secret')
        expect(told).not.toContain('diary__')
        const { value } = JSON.parse(
          told.split('\n').find(line => line.startsWith('{')) ?? '{}',
        ) as {
          value: { calls: readonly Readonly<Record<string, unknown>>[] }
        }
        expect(value.calls).toMatchObject([
          { tool: 'errands__before', outcome: null, texts: null },
          {
            tool: 'errands__say',
            arguments: { command: 'run', params: { word: 'bread' } },
            outcome: 'completed',
            texts: expect.arrayContaining([expect.stringContaining('"said":"bread"')]),
          },
          { tool: 'errands__say', arguments: { params: { word: 'milk' } } },
        ])
      },
    )
    expect(exit).toBe(0)
  },
)
