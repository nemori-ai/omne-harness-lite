import { describe, expect, it } from 'vitest'
import type { AssetsLocal, AssetsReleaseInstallResult } from '@omne-harness/assets-local'
import { canonicalDigest } from '@omne-harness/tool'
import {
  installReleaseAsset,
  preinstalledTarget,
  releaseAssetItem,
  type ReleasePublication,
} from '../../../src/rows/governance/release-asset-installation.ts'

const TENANT = 'tenant-1'
const target = preinstalledTarget('model-provider', 'openrouter', TENANT)

function publication(version: string, text = 'body'): ReleasePublication {
  const body = { text }
  return {
    assetRef: 'harness.model-provider.openrouter',
    pinned: {
      identity: { category: 'model-provider', name: 'openrouter' },
      version,
      source: 'release',
      body,
    } as never,
    publicationRef: {
      assetRef: 'harness.model-provider.openrouter',
      category: 'model-provider',
      name: 'openrouter',
      version,
      source: 'release',
      bodyDigest: canonicalDigest(body).slice(7),
    },
  }
}

function library(result: AssetsReleaseInstallResult) {
  const calls: unknown[] = []
  const owner = {
    async domainRevision() {
      return { kind: 'domain', revision: 0 }
    },
    async installReleaseAssets(input: unknown) {
      calls.push(input)
      return result
    },
  } as unknown as AssetsLocal
  return { owner, calls }
}

const install = (owner: AssetsLocal, published = publication('v1'), ownerRef = 'release') =>
  installReleaseAsset({
    owner,
    tenantRef: TENANT,
    ownerRef,
    publication: published,
    target,
  })

describe('installing what a release brings into a tenant', () => {
  it('builds one release item whose holding the tenant sets and clears from the installing owner', () => {
    expect(
      releaseAssetItem({
        publication: publication('v1'),
        target,
        ownerRef: 'release',
        tenantRef: TENANT,
      }),
    ).toEqual({
      assetRef: 'harness.model-provider.openrouter',
      pinned: publication('v1').pinned,
      holding: {
        holdingRef: target.holdingRef,
        scopeRef: TENANT,
        sources: [
          {
            sourceId: 'tenant',
            ownerRef: 'release',
            scope: { kind: 'tenant', subjectRef: TENANT },
          },
        ],
        grants: [{ sourceId: 'tenant', actions: ['set', 'clear'] }],
      },
    })
  })

  it('answers ready and inactive from the single item outcome', async () => {
    const ready = library({
      kind: 'committed',
      operationId: 'x',
      changed: true,
      items: [
        { assetRef: publication('v1').assetRef, holdingRef: target.holdingRef, status: 'ready' },
      ],
    })
    expect(await install(ready.owner)).toEqual({ kind: 'ready', target })
    const inactive = library({
      kind: 'committed',
      operationId: 'x',
      changed: false,
      items: [
        { assetRef: publication('v1').assetRef, holdingRef: target.holdingRef, status: 'inactive' },
      ],
    })
    expect(await install(inactive.owner)).toEqual({ kind: 'inactive', target })
  })

  it('maps a rejected batch to the phase the reason names and an unknown reply to publication', async () => {
    for (const [result, phase] of [
      [{ kind: 'rejected', reason: 'version_conflict' }, 'publication'],
      [{ kind: 'rejected', reason: 'holding_exists' }, 'holding'],
      [{ kind: 'unknown', operationId: 'x' }, 'publication'],
      [{ kind: 'committed', operationId: 'x', changed: true, items: [] }, 'holding'],
    ] as const) {
      const { owner } = library(result as AssetsReleaseInstallResult)
      expect(await install(owner)).toEqual({ kind: 'unavailable', phase })
    }
  })

  it('derives the operation identity from the owner, tenant and item, the same on repeat', async () => {
    const first = library({
      kind: 'committed',
      operationId: 'x',
      changed: true,
      items: [
        { assetRef: publication('v1').assetRef, holdingRef: target.holdingRef, status: 'ready' },
      ],
    })
    await install(first.owner)
    await install(first.owner)
    expect(first.calls).toHaveLength(2)
    expect(first.calls[0]).toEqual(first.calls[1])
    const other = library({
      kind: 'committed',
      operationId: 'x',
      changed: true,
      items: [
        { assetRef: publication('v1').assetRef, holdingRef: target.holdingRef, status: 'ready' },
      ],
    })
    await install(other.owner, publication('v1'), 'another-owner')
    expect((other.calls[0] as { operationId: string }).operationId).not.toBe(
      (first.calls[0] as { operationId: string }).operationId,
    )
  })

  it('names the holding of a release asset by category and name in the tenant', () => {
    expect(target).toEqual({
      kind: 'asset',
      holdingRef: 'harness.preinstalled.model-provider.openrouter',
      scopeRef: TENANT,
    })
  })
})
