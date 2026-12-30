import { expect } from 'vitest'
import { savedTenant } from '../r9/support.ts'
import { tenantOf } from './protocol-clients.ts'
import type { ReleaseTree } from './release-tree.ts'

/** Turns a switch of the settings page on or off, as a person does there. */
export async function turn(
  tree: ReleaseTree,
  { definition, item }: Readonly<{ definition: string; item: string }>,
  on: boolean,
): Promise<void> {
  const target = {
    tenant: tenantOf(savedTenant(tree.home)),
    owner: { kind: 'independent', providerId: 'session', definitionId: definition },
    item,
  } as const
  const { assets } = tree.clients
  const described = await assets['describe-setting'](target)
  if (described.outcome !== 'succeeded') throw new Error(JSON.stringify(described))
  const { revision } = described.body.item
  const value = { kind: 'ordinary', value: { kind: 'boolean', value: on } } as const
  const operation = `turn-${item}-${String(on)}`
  const written = await assets['set-setting']({
    ...target,
    operation,
    expectedRevision: revision,
    value,
  })
  expect(written).toMatchObject({ outcome: 'succeeded' })
}
