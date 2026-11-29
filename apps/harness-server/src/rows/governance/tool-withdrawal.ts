import type { AssetsLocal } from '@omne-harness/assets-local'
import type { createStandaloneSettingsOwner } from '@omne-harness/settings-local'
import { canonicalDigest } from '@omne-harness/tool'
import {
  TOOL_GOVERNANCE_OWNER,
  toolSettingsDefinitionOf,
} from '../../entry/tool-permission-release.ts'
import { organizationSettingsSource } from './organization-settings.ts'
import { preinstalledTarget } from './release-asset-installation.ts'

type Dropped = Readonly<{
  assets: AssetsLocal
  tenantRef: string
  category: string
  /** The names the current release brings in this category. */
  current: ReadonlySet<string>
}>

type Withdrawal = Omit<Dropped, 'category'> &
  Readonly<{
    organizationTargets: ReturnType<typeof createStandaloneSettingsOwner>
    organizationId: string
  }>

const operationOf = (command: unknown) => canonicalDigest({ owner: TOOL_GOVERNANCE_OWNER, command })

async function droppedNames(input: Dropped): Promise<readonly string[] | undefined> {
  const dropped: string[] = []
  for (let after: string | null = null; ;) {
    const page = await input.assets.listHeld({ category: input.category, after, limit: 100 })
    if (page.kind !== 'page') return undefined
    for (const item of page.items) {
      const installed = preinstalledTarget(input.category, item.name, input.tenantRef).holdingRef
      if (item.holdingRef === installed && !input.current.has(item.name)) dropped.push(item.name)
    }
    if (page.next === null) return dropped
    after = page.next
  }
}

async function withdrawHolding(input: Dropped, name: string): Promise<boolean> {
  const target = preinstalledTarget(input.category, name, input.tenantRef)
  const lookup = { holdingRef: target.holdingRef, scopeRef: target.scopeRef }
  const current = await input.assets.readHolding(lookup)
  if (current.kind !== 'holding') return current.kind === 'absent'
  if (current.holding.state !== 'held') return true
  const command = {
    ...lookup,
    expectedRevision: current.holding.revision,
    change: { kind: 'withdraw' as const },
  }
  await input.assets.changeHolding({ ...command, operationId: operationOf(command) })
  const after = await input.assets.readHolding(lookup)
  return after.kind === 'holding' && after.holding.state === 'withdrawn'
}

async function withdrawSource(input: Withdrawal, name: string): Promise<boolean> {
  const { target } = organizationSettingsSource({
    organizationId: input.organizationId,
    definition: toolSettingsDefinitionOf(name),
  })
  const current = await input.organizationTargets.readTarget(target)
  if (current.kind !== 'found') return current.kind === 'not_found'
  if (current.retired || current.withdrawn) return true
  const command = {
    kind: 'withdraw' as const,
    target,
    expectedRevision: current.projection.ownerRevision,
  }
  await input.organizationTargets.mutate({ ...command, operationId: operationOf(command) })
  const after = await input.organizationTargets.readTarget(target)
  return after.kind === 'found' && after.withdrawn
}

/** What an earlier release installed in a category and this one does not bring is withdrawn; what the tenant stored for it stays. */
export async function withdrawDropped(
  input: Dropped,
  alongside: (name: string) => Promise<boolean> = async () => true,
): Promise<boolean> {
  const dropped = await droppedNames(input)
  if (dropped === undefined) return false
  for (const name of dropped) {
    // The holding goes last: while it is held, the next opening finds the name and finishes what this one left.
    if (!(await alongside(name)) || !(await withdrawHolding(input, name))) return false
  }
  return true
}

/** The tools a release dropped: their holdings, and their organization sources alongside. */
export const withdrawDroppedTools = (input: Withdrawal): Promise<boolean> =>
  withdrawDropped({ ...input, category: 'tool' }, name => withdrawSource(input, name))
