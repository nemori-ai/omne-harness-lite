import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import type { ReleaseTree } from '../../support/release-tree.ts'
import { treeOf } from '../media-intake/support.ts'

const SETTING = { kind: 'independent', providerId: 'media', definitionId: 'converters' } as const
const ITEM = 'by-kind'
let writes = 0

/** Names the converters of a tenant, by kind of medium, as a person does in the settings; a kind left out goes back to the official one. */
export async function nameConverters(
  tree: ReleaseTree,
  tenant: ReturnType<typeof tenantOf>,
  names: Readonly<Record<string, string>>,
): Promise<void> {
  const { assets } = tree.clients
  const target = { tenant, owner: SETTING, item: ITEM }
  const read = await assets['describe-setting'](target)
  if (read.outcome !== 'succeeded') throw new Error(JSON.stringify(read))
  writes += 1
  const written = await assets['set-setting']({
    ...target,
    operation: `converters-${String(writes)}`,
    expectedRevision: read.body.item.revision,
    value: { kind: 'ordinary', value: treeOf(names) as never },
  })
  if (written.outcome !== 'succeeded') throw new Error(JSON.stringify(written))
}

/** Makes one converter of the tenant's own for each kind, with the engine given, and names it for that kind; answers the version of each. */
export async function ownConverters(
  tree: ReleaseTree,
  engines: Readonly<Record<string, string>>,
): Promise<Readonly<Record<string, string>>> {
  const tenant = tenantOf(savedTenant(tree.home))
  const versions: Record<string, string> = {}
  for (const [kind, engine] of Object.entries(engines)) {
    const made = await tree.clients.assets['create-asset']({
      tenant,
      operation: `define-${kind}`,
      category: 'converter',
      name: ownName(kind),
      body: treeOf({ kind, engine, parameters: {}, egress: { kind: 'in-process' } }),
    })
    if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
    versions[kind] = made.body.version
  }
  const names = Object.keys(engines).map(kind => [kind, ownName(kind)])
  await nameConverters(tree, tenant, Object.fromEntries(names))
  return versions
}

export const ownName = (kind: string): string => `own-${kind}`
