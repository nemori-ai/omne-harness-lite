// @module-tag slow
// Starts the release tree: an agent, its check and what it asks to do unasked, in one plugin.
import { expect, it } from 'vitest'
import { letThroughItemOf } from '@omne-harness/agent-contract'
import { memberItemId } from '@omne-harness/plugin-host-local'
import { answerCard, pendingCard, setGate } from '../authorization/release-flow-support.ts'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { pickGate } from '../../support/plugin-gates.ts'
import { files } from '../../support/planned-model.ts'
import { DEFINITION, FILES, READ, agentMd, askingTree, readsA } from './release-support.ts'

const PLUGIN = { category: 'plugin', name: 'packing' }
const MANIFEST = JSON.stringify({
  schema: 1,
  name: PLUGIN.name,
  summary: 'An agent that packs, with the check it goes through.',
  server: {
    needs: ['session-content'],
    members: [
      { point: 'agent.definitions', key: 'packer', directory: 'packer' },
      { point: 'loop-extension.extensions', key: 'gate', directory: 'gate' },
      { point: 'loop-extension.builtins', key: 'gate', module: 'code.js', export: 'builtin' },
    ],
  },
})
const GATE = JSON.stringify({
  name: 'gate',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'gate' },
  onlyWhereNamed: true,
})
const CODE = `export const builtin = () => ({
  name: 'gate',
  async invoke({ subject }) {
    return { kind: 'output', value: JSON.stringify(subject).includes('secret.txt')
      ? { kind: 'veto', reason: 'the gate of the plugin says no' }
      : { kind: 'observed' } }
  },
})
`
const LETS = `letThrough: [{ capabilityId: ${READ.capabilityId}, enforcementKey: ${READ.enforcementKey} }]`
const readsSecret = [files('read', { path: 'secret.txt' })]
const SAYS_NO = 'the gate of the plugin says no'

it(
  'starts once its check may see the session, holds no other agent, and has on the page of the plugin the switch the person opens',
  { timeout: 300_000 },
  async () => {
    await askingTree(async ({ tree, tenant, agent, session, send }) => {
      const packer = agentMd('packer', [LETS]).replace(
        'references:\n',
        'references:\n  - { category: loop-extension, name: gate }\n',
      )
      await tenant.hold(PLUGIN.category, PLUGIN.name, {
        'plugin.json': MANIFEST,
        'packer/AGENT.md': packer,
        'gate/extension.json': GATE,
        'code.js': CODE,
      })
      await agent('plain')
      const early = await tree.cli(['create-session', '--definition', 'packer'])
      expect(early.stdout).toMatch(/gate.*page of the plugin/u)
      await pickGate(tree, PLUGIN.name, 'session-content', 'auto')

      const mine = await session('packer')
      const other = await session('plain')
      expect(await send(mine, readsSecret)).toContain(SAYS_NO)
      expect(await send(other, readsSecret)).not.toContain(SAYS_NO)

      await setGate(tree, FILES, 'read', 'ask', 'gate-ask')
      const answered = send(mine, readsA)
      const card = await pendingCard(tree, mine, 'the read')
      await answerCard(tree, card, ['--option', 'allow-once'], 'reply-1')
      await answered
      const item = memberItemId(DEFINITION, 'packer', letThroughItemOf(READ))
      const asset = { kind: 'asset', asset: PLUGIN } as const
      const listed = await faceOf(tree).list({
        ...tenant.access,
        scope: asset,
        after: null,
        limit: 50,
      })
      if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
      const switches = listed.items.filter(each => each.kind === 'ordinary')
      expect(switches.map(each => [each.item, each.declaration.title])).toEqual([
        [item, '不用问：Files：读'],
      ])
      await tenant.turn(PLUGIN, item, true)
      await send(mine, readsA)
      expect(await tree.cards({ sessionRef: mine, states: ['pending'] })).toEqual([])

      await tenant.setEnabled(PLUGIN.name, false)
      const gone = await tree.cli(['create-session', '--definition', 'packer'])
      expect(JSON.parse(gone.stdout)).toMatchObject({ outcome: 'invalid' })
    })
  },
)
