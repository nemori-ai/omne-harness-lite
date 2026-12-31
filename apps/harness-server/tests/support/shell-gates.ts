import { expect } from 'vitest'
import { SHELL, faceOf } from '../governance/tenant-settings-support.ts'
import { loginAccess } from '../model/public-stream-support.ts'
import type { ReleaseTree } from './release-tree.ts'

/** What a person picks for a gate of Shell, or for one target of it. */
export async function pickAtShell(
  tree: ReleaseTree,
  gate: 'run' | 'network' | 'host',
  pick: 'auto' | 'deny' | 'ask',
  target?: string,
) {
  const face = faceOf(tree)
  const { principal, tenant } = await loginAccess(tree)
  const item = { principal, tenant, owner: SHELL, item: gate }
  const before = await face.describe(item)
  if (before.kind !== 'described') throw new Error(JSON.stringify(before))
  const written = await face.set({
    ...item,
    operation: `pick-${gate}-${pick}-${target ?? 'all'}`,
    expectedRevision: before.item.revision,
    value: { kind: 'permission', pick, ...(target === undefined ? {} : { target }) },
  })
  expect(written).toMatchObject({ kind: 'written' })
}
