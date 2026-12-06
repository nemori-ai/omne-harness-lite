import { defineSettings, type SettingDefinitions } from '@omne-harness/settings'
import type { PinnedBody } from './adoption.ts'
import type { CategoryContracts } from './category-point.ts'
import type { CapabilityId, SyncBodyContract } from './identity.ts'
import { readSnapshot } from './read-body.ts'

export type AssetSettingsProjection =
  | Readonly<{
      kind: 'declared'
      assetRef: string
      version: string
      source: string
      definition: SettingDefinitions
    }>
  | Readonly<{ kind: 'none' }>
  | Readonly<{
      kind: 'rejected'
      reason: 'invalid_body' | 'unknown_category' | 'invalid_declaration' | 'provider_unavailable'
    }>

type ProjectionInput = Readonly<{ assetRef: string; pinned: PinnedBody }>

function declared(
  input: ProjectionInput,
  provided: SettingDefinitions | null | undefined,
): AssetSettingsProjection {
  if (provided === null || provided === undefined) return Object.freeze({ kind: 'none' })
  const checked = defineSettings(provided)
  if (checked.kind !== 'defined') return { kind: 'rejected', reason: 'invalid_declaration' }
  return Object.freeze({
    kind: 'declared',
    assetRef: input.assetRef,
    version: input.pinned.version,
    source: input.pinned.source,
    definition: checked.definition,
  })
}

const contextOf = (input: ProjectionInput) => ({
  assetRef: input.assetRef,
  capabilityName: input.pinned.identity.name,
  definition: input.pinned.version,
})

/** The settings an asset declares, judged by the contract its category gives now; a category from a tenant's code answers later. */
export async function projectAssetSettings(
  categories: CategoryContracts,
  input: ProjectionInput,
): Promise<AssetSettingsProjection> {
  if (!input.assetRef || readSnapshot(input.pinned.body) === undefined)
    return { kind: 'rejected', reason: 'invalid_body' }
  const contract = categories.lookup(input.pinned.identity.category)
  if (!contract) return { kind: 'rejected', reason: 'unknown_category' }
  try {
    if (!(await contract.judge(input.pinned.body, contextOf(input))).ok)
      return { kind: 'rejected', reason: 'invalid_body' }
    return declared(input, await contract.settings?.(input.pinned.body, contextOf(input)))
  } catch {
    return { kind: 'rejected', reason: 'provider_unavailable' }
  }
}

/** The capabilities a body references, by the contract its category gives now; a category gone since answers by throwing. */
export async function referencesOf(
  categories: CategoryContracts,
  input: ProjectionInput,
): Promise<readonly CapabilityId[]> {
  const contract = categories.lookup(input.pinned.identity.category)
  if (!contract) throw new Error(`category ${input.pinned.identity.category} is not there`)
  return contract.references(input.pinned.body, contextOf(input))
}

/** The same for an official asset, whose contract the host wrote and which answers at once. */
export function projectOfficialSettings(
  contract: SyncBodyContract,
  input: ProjectionInput,
): AssetSettingsProjection {
  if (!input.assetRef || readSnapshot(input.pinned.body) === undefined)
    return { kind: 'rejected', reason: 'invalid_body' }
  try {
    if (!contract.judge(input.pinned.body, contextOf(input)).ok)
      return { kind: 'rejected', reason: 'invalid_body' }
    return declared(input, contract.settings?.(input.pinned.body, contextOf(input)))
  } catch {
    return { kind: 'rejected', reason: 'provider_unavailable' }
  }
}
