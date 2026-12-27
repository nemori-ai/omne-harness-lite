import type { Access, WorkspaceId } from '@omne-harness/legal-identity'
import type { InstanceView, WorkspaceCatalog } from '@omne-harness/workspace-contract'

const DESCRIBED_AT_ONCE = 8

export type HeldInstance = InstanceView & Readonly<{ workspace: WorkspaceId }>

/** Every instance of every workspace the tenant takes part in, in the order of the catalog. Null: it cannot be told now. */
export async function heldInstances(
  catalog: WorkspaceCatalog<unknown> | undefined,
  access: Access<unknown>,
  signal?: AbortSignal,
): Promise<readonly HeldInstance[] | null> {
  const listed = await catalog?.list(access)
  if (catalog === undefined || listed?.kind !== 'read') return null
  const found: (readonly HeldInstance[])[] = listed.value.map(() => [])
  const left = listed.value.entries()
  const work = async (): Promise<void> => {
    for (const [at, { workspace }] of left) {
      if (signal?.aborted === true) return
      const view = await catalog.describe(access, workspace)
      if (view.kind === 'read')
        found[at] = view.value.instances.map(each => ({ ...each, workspace }))
    }
  }
  await Promise.all(Array.from({ length: DESCRIBED_AT_ONCE }, work))
  return signal?.aborted === true ? null : found.flat()
}
