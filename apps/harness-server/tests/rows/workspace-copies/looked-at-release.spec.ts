// @module-tag slow
// A plugin that looks at what every action gave, in a project that names a check: the check is an action like any other,
// so the plugin looks at it too, and the line lands. On the release tree with a planned model.
import { SHARED_SETTINGS } from '@omne-harness/workspace-contract'
import { expect, it } from 'vitest'
import { plannedModel } from '../../support/planned-model.ts'
import { pickGate } from '../../support/plugin-gates.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { historyOf, onReleaseTree } from '../../support/release-tree.ts'
import { dispatcherIn, newBase, registered, report, shopIn, textAt, write } from './lines.ts'

const CHECK = 'test -f src/fee.ts'
const PLUGIN = {
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'looker',
    summary: 'Looks at what every action gave.',
    server: {
      needs: ['session-content'],
      members: [
        { point: 'loop-extension.extensions', key: 'looker', directory: 'looker' },
        { point: 'loop-extension.builtins', key: 'looker', module: 'code.js', export: 'builtin' },
      ],
    },
  }),
  'looker/extension.json': JSON.stringify({
    name: 'looker',
    position: 'after_action',
    dimension: { scope: 'each' },
    power: 'rewrite',
    implementation: { kind: 'builtin', builtinName: 'looker' },
  }),
  'code.js': `export const builtin = () => ({
  name: 'looker',
  async invoke({ subject }) {
    const seen = { kind: 'text', id: 'looked-at', visibility: { toHuman: true, toModel: false }, text: 'seen' }
    const candidate = { ...subject.candidate, blocks: [...subject.candidate.blocks, seen] }
    return { kind: 'output', value: { kind: 'rewrite', subject: { ...subject, candidate } } }
  },
})
`,
}

it(
  'a line lands after its check where a plugin looks at every action',
  { timeout: 300_000 },
  async () => {
    const settings = { [SHARED_SETTINGS]: JSON.stringify({ copies: { check: CHECK } }) }
    const root = shopIn(newBase(), { 'src/tax.ts': 'tax: none\n', ...settings })
    const options = { script: plannedModel, permission: 'bypass-permissions' } as const
    const exit = await onReleaseTree(options, async tree => {
      const { tenant } = tree.registrar()
      const made = await uploadPlugin(tree.clients.assets, tenant, 'looker', PLUGIN)
      expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
      await pickGate(tree, 'looker', 'session-content', 'auto')
      const { begun, ended } = await dispatcherIn(tree, await registered(tree, root))
      const line = await begun('fee', [
        [write('src/fee.ts', 'fee: one\n')],
        [report('fee is done')],
      ])
      expect((await ended(line.id)).landing).toMatchObject({ kind: 'landed' })
      expect(textAt(root, 'src/fee.ts')).toBe('fee: one\n')
      const shown = JSON.stringify(await historyOf(tree, String(line.session)))
      expect(shown).toContain('looked-at')
    })
    expect(exit).toBe(0)
  },
)
