// @module-tag slow
// The wording of a gate is how it is presented: rewording the template keeps the gate and what was picked.
import { afterEach, expect, it } from 'vitest'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { gateInForce } from '../../support/gate-in-force.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTreeRuns,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { PROBE, PROBE_ROW, PROBE_TEMPLATE, probeBody, probeWording } from './gated-fixture.ts'

const REWORDED = {
  ...PROBE_TEMPLATE,
  gates: [
    {
      ...PROBE_TEMPLATE.gates[0]!,
      title: '调用它的动作',
      description: 'agent 用 {name} 的动作之前，要不要先问你。',
    },
  ],
}
const owner = { kind: 'asset', category: PROBE, name: 'alpha' } as const

afterEach(() => {
  probeWording.template = PROBE_TEMPLATE
})

async function permission(tree: ReleaseTree) {
  const tenant = tenantOf(savedTenant(tree.home))
  const deadline = Date.now() + 60_000
  for (;;) {
    const read = await tree.clients.assets['describe-setting']({ tenant, owner, item: 'invoke' })
    const gate = gateInForce(read)
    if (gate !== undefined) return gate
    if (Date.now() > deadline) throw new Error(`the gate is not in force: ${JSON.stringify(read)}`)
    await new Promise(resolve => setTimeout(resolve, 200))
  }
}

it(
  'a reworded gate template keeps the held capability gated, with the new words and the pick',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const options = {
      script: toolCallsThenText(() => []),
      addedRows: [PROBE_ROW],
      rowConfig: { governance: { categoryGates: [PROBE_TEMPLATE] } },
    }
    const exitCodes = await onReleaseTreeRuns(options, [
      async tree => {
        await settledSession(tree, 'hello')
        const tenant = tenantOf(savedTenant(tree.home))
        const created = await tree.clients.assets['create-asset']({
          tenant,
          operation: 'create-alpha',
          category: PROBE,
          name: 'alpha',
          body: probeBody('https://alpha.example') as never,
        })
        expect(created).toMatchObject({ outcome: 'succeeded' })
        const gate = await permission(tree)
        expect(gate.declaration.title).toBe('调用')
        expect(gate.declaration.purpose).toBe('alpha 的每个动作都按这一项放行。')
        const picked = await tree.clients.assets['set-setting']({
          tenant,
          owner,
          item: 'invoke',
          operation: 'alpha-deny',
          expectedRevision: gate.revision,
          value: { kind: 'permission', pick: 'deny' },
        })
        expect(picked).toMatchObject({ outcome: 'succeeded' })
        probeWording.template = REWORDED
        options.rowConfig = { governance: { categoryGates: [REWORDED] } }
      },
      async tree => {
        const gate = await permission(tree)
        expect(gate.declaration.title).toBe('调用它的动作')
        expect(gate.declaration.purpose).toBe('agent 用 alpha 的动作之前，要不要先问你。')
        expect(gate).toMatchObject({ own: 'deny', effective: { kind: 'prohibited', by: 'tenant' } })
      },
    ])
    expect(exitCodes).toEqual([0, 0])
  },
)
