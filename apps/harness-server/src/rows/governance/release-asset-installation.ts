import type { PinnedBody } from '@omne-harness/assets'
import type {
  AssetsLocal,
  AssetsReleaseItem,
  AssetsReleaseItemOutcome,
} from '@omne-harness/assets-local'
import type { AssetTarget } from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool'

/** What a release brings into a tenant: one pinned body under an asset reference. */
export type ReleasePublication = Readonly<{
  assetRef: string
  pinned: PinnedBody
  publicationRef: Readonly<{
    assetRef: string
    category: string
    name: string
    version: string
    source: string
    bodyDigest: string
  }>
}>

export type ReleaseAssetInstallation =
  | Readonly<{ kind: 'ready'; target: AssetTarget }>
  | Readonly<{ kind: 'inactive'; target: AssetTarget }>
  | Readonly<{ kind: 'unavailable'; phase: 'publication' | 'holding' }>

export function releaseAssetItem(
  input: Readonly<{
    publication: ReleasePublication
    target: AssetTarget
    ownerRef: string
    tenantRef: string
  }>,
): AssetsReleaseItem {
  return {
    assetRef: input.publication.assetRef,
    pinned: input.publication.pinned,
    holding: {
      holdingRef: input.target.holdingRef,
      scopeRef: input.target.scopeRef,
      sources: [
        {
          sourceId: 'tenant',
          ownerRef: input.ownerRef,
          scope: { kind: 'tenant', subjectRef: input.tenantRef },
        },
      ],
      grants: [{ sourceId: 'tenant', actions: ['set', 'clear'] }],
    },
  }
}

export function releaseAssetOutcome(
  outcome: AssetsReleaseItemOutcome,
  target: AssetTarget,
): ReleaseAssetInstallation {
  return { kind: outcome.status, target }
}

/** A reply that was lost is recognised by asking the same operation again, once. */
export async function recognised<T extends Readonly<{ kind: string }>>(
  ask: () => Promise<T>,
): Promise<T> {
  const first = await ask()
  return first.kind === 'unknown' ? ask() : first
}

/** The holding a release installs for one of its assets in a tenant. */
export function preinstalledTarget(category: string, name: string, tenantRef: string): AssetTarget {
  return {
    kind: 'asset',
    holdingRef: `harness.preinstalled.${category}.${name}`,
    scopeRef: tenantRef,
  }
}

export async function installReleaseAsset(
  input: Readonly<{
    owner: AssetsLocal
    tenantRef: string
    ownerRef: string
    publication: ReleasePublication
    target: AssetTarget
  }>,
): Promise<ReleaseAssetInstallation> {
  const item = releaseAssetItem({
    publication: input.publication,
    target: input.target,
    ownerRef: input.ownerRef,
    tenantRef: input.tenantRef,
  })
  const revision = await input.owner.domainRevision()
  const command = {
    operationId: canonicalDigest({
      owner: input.ownerRef,
      tenant: input.tenantRef,
      item,
      revision: revision.kind === 'domain' ? revision.revision : 0,
    }),
    items: [item],
  }
  const result = await recognised(() => input.owner.installReleaseAssets(command))
  if (result.kind !== 'committed') {
    const holding =
      result.kind === 'rejected' &&
      ['holding_exists', 'holding_removed', 'not_found'].includes(result.reason)
    return { kind: 'unavailable', phase: holding ? 'holding' : 'publication' }
  }
  const outcome = result.items[0]
  return outcome === undefined
    ? { kind: 'unavailable', phase: 'holding' }
    : releaseAssetOutcome(outcome, input.target)
}
