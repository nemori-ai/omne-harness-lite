import {
  UNKNOWN_PUBLISHER,
  digestBytes,
  isReadBody,
  pinBody,
  type CapabilityId,
  type JsonValue,
  type PackageRejection,
  type PublishContent,
  type PublishExpectation,
  type Publisher,
  type TenantCheckOutcome,
  type TenantPublisher,
  type TenantPublishOutcome,
  type TenantPublishRefusal,
} from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import { digest } from './encoding.ts'
import { originOf, TENANT_PUBLISHING_OWNER } from './origin.ts'
import { publishedAssetRef, type PackageHolding, type PackagePublishResult } from './packages.ts'
import type { Failure } from './schema.ts'
import type { AssetsLocal, AssetsMutationResult } from './types.ts'

type Refused = TenantPublishRefusal

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' } as const)
const CONFLICT = Object.freeze({ kind: 'conflict' } as const)
const invalid = (reason: string): Refused => Object.freeze({ kind: 'invalid', reason })

const REJECTIONS: Readonly<Record<Failure['reason'], Refused>> = Object.freeze({
  invalid_input: invalid('invalid-input'),
  limit_exceeded: invalid('limit-exceeded'),
  forbidden: Object.freeze({ kind: 'denied' }),
  unavailable: UNAVAILABLE,
  closing: UNAVAILABLE,
  unsupported: UNAVAILABLE,
  missing_definition: UNAVAILABLE,
  invalid_selection: UNAVAILABLE,
  revision_conflict: CONFLICT,
  version_conflict: CONFLICT,
  identity_conflict: CONFLICT,
  holding_exists: CONFLICT,
  holding_removed: CONFLICT,
  holding_withdrawn: CONFLICT,
  operation_conflict: Object.freeze({ kind: 'operation-conflict' }),
  unknown_category: Object.freeze({ kind: 'unknown-category' }),
})

/** What a publication refused by the store answers, by the store's reason. */
export function publishRejected(reason: string): Refused {
  return Object.hasOwn(REJECTIONS, reason) ? REJECTIONS[reason as Failure['reason']] : UNAVAILABLE
}
const rejected = publishRejected

function packageRejected(rejection: PackageRejection): Refused {
  switch (rejection.kind) {
    case 'not-configured':
      return UNAVAILABLE
    case 'unknown-category':
      return REJECTIONS.unknown_category
    case 'not-a-directory-category':
      return invalid('not-a-directory-category')
    case 'limit-exceeded':
      return invalid(`limit-exceeded:${rejection.limit}`)
    case 'invalid-package':
      return invalid(rejection.reason)
    case 'source-failed':
      return rejection.failure === 'unavailable'
        ? UNAVAILABLE
        : invalid(`source-failed:${rejection.failure}`)
    case 'record-rejected':
      return rejected(rejection.reason)
  }
}

function published(ref: string, version: string, changed: boolean): TenantPublishOutcome {
  return { kind: 'published', version, holdingRef: ref, changed }
}

function packageOutcome(result: PackagePublishResult, ref: string): TenantPublishOutcome {
  switch (result.kind) {
    case 'published':
      return published(ref, result.version, result.changed)
    case 'conflict':
      return CONFLICT
    case 'unknown':
      return result
    case 'rejected':
      return packageRejected(result.rejection)
  }
}

function mutationOutcome(
  result: AssetsMutationResult,
  ref: string,
  version: string,
): TenantPublishOutcome {
  switch (result.kind) {
    case 'committed':
      return published(ref, version, result.changed)
    case 'unknown':
      return result
    case 'rejected':
      return rejected(result.reason)
  }
}

/** A holding minted by a publication: the same operation always mints the same reference. */
export function newHoldingRef(operationId: string): string {
  return `held-${digest(operationId).slice(0, 32)}`
}

/** The tenant source of a published holding: the tenant can set and clear its settings. */
function tenantHolding(tenantRef: string, holdingRef: string): PackageHolding {
  return {
    holdingRef,
    sources: [
      {
        sourceId: 'tenant',
        ownerRef: TENANT_PUBLISHING_OWNER,
        scope: { kind: 'tenant', subjectRef: tenantRef },
      },
    ],
    grants: [{ sourceId: 'tenant', actions: ['set', 'clear'] }],
  }
}

/** The holding held now, if any; a publication with none held mints one. */
type Placement = Readonly<{ holdingRef: string | undefined }> | Readonly<{ refused: Refused }>

/** A new version goes to the holding that is held now, unless the deployment holds it. */
async function placementOf(local: AssetsLocal, capability: CapabilityId): Promise<Placement> {
  const held = await local.readHeldCapability({ capability })
  if (held.kind === 'rejected') return { refused: rejected(held.reason) }
  if (held.kind === 'absent') return { holdingRef: undefined }
  if (originOf(held.holding) === 'official') return { refused: invalid('held-by-deployment') }
  return { holdingRef: held.holding.holdingRef }
}

const SOURCE = 'tenant-publishing'

const versionOfData = (body: JsonValue) =>
  digestBytes(new TextEncoder().encode(writeJsonText(body)))

type Published = Readonly<{
  operationId: string
  capability: CapabilityId
  holding: PackageHolding
  publisher: Publisher
  expect: PublishExpectation | undefined
}>

export function createTenantPublisher(local: AssetsLocal, tenantRef: string): TenantPublisher {
  async function publishData(body: JsonValue, input: Published) {
    const { operationId, capability, holding, publisher } = input
    if (!isReadBody(body)) return invalid('body-not-read')
    const ref = publishedAssetRef(capability)
    const version = versionOfData(body)
    const asset = await local.readAsset({ assetRef: ref })
    if (asset.kind === 'rejected') return rejected(asset.reason)
    const current = asset.kind === 'asset' ? asset.asset.revision : 0
    const result = await local.publishAndHold({
      operationId,
      assetRef: ref,
      expectedRevision: input.expect === 'absent' ? 0 : current,
      pinned: pinBody({ identity: capability, version, source: SOURCE, body }),
      holding: { scopeRef: tenantRef, ...holding },
      publisher,
    })
    return mutationOutcome(result, holding.holdingRef, version)
  }
  async function publishContent(content: PublishContent, input: Published) {
    if (content.kind === 'data') return publishData(content.body, input)
    const { operationId, capability, holding, publisher, expect } = input
    const result = await local.packages.publish({
      capability,
      from: content.from,
      operationId,
      holding,
      publisher,
      expect,
    })
    return packageOutcome(result, holding.holdingRef)
  }
  /** The judgment of the content alone: the version it would have and what it references. */
  async function judgeContent(
    capability: CapabilityId,
    content: PublishContent,
  ): Promise<TenantCheckOutcome> {
    if (content.kind === 'directory') {
      const checked = await local.packages.check({ capability, from: content.from })
      return checked.kind === 'checked' ? checked : packageRejected(checked.rejection)
    }
    if (!isReadBody(content.body)) return invalid('body-not-read')
    const version = versionOfData(content.body)
    const checked = await local.checkPublication({
      operationId: 'check',
      assetRef: publishedAssetRef(capability),
      expectedRevision: 0,
      pinned: pinBody({ identity: capability, version, source: SOURCE, body: content.body }),
    })
    if (checked.kind === 'rejected') return rejected(checked.reason)
    return { kind: 'checked', version, references: checked.references }
  }
  return Object.freeze({
    async publish({ operationId, capability, content, publisher = UNKNOWN_PUBLISHER, expect }) {
      const placement = await placementOf(local, capability)
      if ('refused' in placement) return placement.refused
      const holdingRef = placement.holdingRef ?? newHoldingRef(operationId)
      const holding = tenantHolding(tenantRef, holdingRef)
      return publishContent(content, { operationId, capability, holding, publisher, expect })
    },
    async check({ capability, content, expect }) {
      const placement = await placementOf(local, capability)
      if ('refused' in placement) return placement.refused
      const judged = await judgeContent(capability, content)
      if (judged.kind !== 'checked' || expect !== 'absent') return judged
      const asset = await local.readAsset({ assetRef: publishedAssetRef(capability) })
      if (asset.kind === 'rejected') return rejected(asset.reason)
      return asset.kind === 'asset' ? CONFLICT : judged
    },
  })
}
