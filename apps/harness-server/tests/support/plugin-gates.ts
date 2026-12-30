import { expect } from 'vitest'
import { savedTenant } from '../r9/support.ts'
import { tenantOf } from './protocol-clients.ts'
import type { ReleaseTree } from './release-tree.ts'
import { settled } from './tools-flow.ts'

const ownerOf = (plugin: string) => ({ kind: 'asset', category: 'plugin', name: plugin }) as const

/** A gate of a plugin as the settings show it, once it is one a person can pick at. */
export async function gateItem(tree: ReleaseTree, plugin: string, item: string) {
  const tenant = tenantOf(savedTenant(tree.home))
  const read = await tree.clients.assets['describe-setting']({
    tenant,
    owner: ownerOf(plugin),
    item,
  })
  return read.outcome === 'succeeded' && read.body.item.kind === 'permission'
    ? read.body.item
    : undefined
}

/** What a person picks at a gate of a plugin, for all of its sessions. */
export async function pickGate(
  tree: ReleaseTree,
  plugin: string,
  item: string,
  value: 'deny' | 'auto',
) {
  const read = await settled(
    tree,
    `the gate ${item} to be adopted`,
    () => gateItem(tree, plugin, item),
    found => found !== undefined,
  )
  const written = await tree.clients.assets['set-setting']({
    tenant: tenantOf(savedTenant(tree.home)),
    owner: ownerOf(plugin),
    item,
    operation: `${plugin}-${item}-${read!.revision}`,
    expectedRevision: read!.revision,
    value: { kind: 'permission', pick: value },
  })
  expect(written, `${item} ${value}`).toMatchObject({ outcome: 'succeeded' })
}
