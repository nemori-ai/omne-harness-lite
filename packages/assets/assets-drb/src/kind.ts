import {
  capabilityId,
  type CapabilityId,
  type ManagedAsset,
  type TenantManagement,
} from '@omne-harness/assets'
import {
  settledOnWake,
  NO_CONTRIBUTION,
  type Asker,
  type Availability,
  type Json,
  type Resolved,
  type ResourceKind,
  type ResourceRef,
} from '@omne-harness/drb-contract'
import { extensionOperations } from './operations.ts'

export const ASSET_KIND = 'asset'

/** What the asset kind asks of the assets: how one asset stands for the acting tenant, read now. */
export type AssetMemberPorts = Readonly<{ describe: TenantManagement<unknown>['describe'] }>

type Use = 'capability' | 'object'
type Target = Readonly<{ capability: CapabilityId; as: Use }>
type Held = Extract<ManagedAsset, Readonly<{ kind: 'asset' }>>

type Look =
  | Readonly<{ state: 'found'; asset: Held }>
  | Readonly<{ state: 'not-found' }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

const NOT_FOUND = 'no such asset, or you may not see it'

/** The identity is `<category>:<name>`, the way the assets write what brought a definition; the scope is `{ as }`. */
function targetOf(ref: ResourceRef): Target | null {
  const colon = ref.identity.indexOf(':')
  if (colon < 0) return null
  const made = capabilityId(ref.identity.slice(0, colon), ref.identity.slice(colon + 1))
  if (!made.ok) return null
  const scope = ref.scope
  if (typeof scope !== 'object' || scope === null || Array.isArray(scope)) return null
  const { as, ...rest } = scope as Readonly<Record<string, Json>>
  if (Object.keys(rest).length > 0 || (as !== 'capability' && as !== 'object')) return null
  return { capability: made.id, as }
}

const failed = (error: unknown) =>
  `the assets could not be asked: ${error instanceof Error ? error.message : 'it threw'}`

async function lookAt(ports: AssetMemberPorts, ref: ResourceRef, asker: Asker): Promise<Look> {
  const target = targetOf(ref)
  if (target === null) return { state: 'not-found' }
  const read = await ports
    .describe({ tenant: asker.tenant, principal: asker.principal, capability: target.capability })
    .catch((error: unknown) => ({ kind: 'thrown', reason: failed(error) }) as const)
  switch (read.kind) {
    case 'asset':
      return { state: 'found', asset: read }
    case 'absent':
    case 'denied':
      return { state: 'not-found' }
    case 'unavailable':
      return { state: 'basis-unavailable', reason: 'the assets cannot be read now' }
    case 'thrown':
      return { state: 'basis-unavailable', reason: read.reason }
  }
}

function resolved(look: Look, ref: ResourceRef): Resolved {
  if (look.state !== 'found') return look
  const summary = look.asset.row.summary
  return {
    state: 'found',
    title: summary?.title ?? ref.identity,
    describe: summary?.description ?? `version ${look.asset.row.version}`,
  }
}

const FILTERED = {
  disabled: 'it is disabled; enable it to use it',
  ineligible: 'this tenant has no eligibility to use it',
  blocked: 'a layer above blocks it',
} as const

function available(look: Look): Availability {
  if (look.state === 'not-found') return { state: 'unavailable', reason: NOT_FOUND }
  if (look.state === 'basis-unavailable') return look
  const standing = look.asset.standing
  switch (standing.kind) {
    case 'selected':
      return { state: 'ready' }
    case 'filtered':
      return {
        state: 'unavailable',
        reason:
          standing.by === undefined
            ? FILTERED[standing.reason]
            : `${FILTERED[standing.reason]} (${standing.by})`,
      }
    case 'unavailable':
      return {
        state: 'basis-unavailable',
        reason: `the layer ${standing.layer} cannot be read now`,
      }
  }
}

/** The DRB resource kind `asset`: one asset, held as a capability of the selected resource layer or as an object to manage. */
export function createAssetKind(ports: AssetMemberPorts): ResourceKind {
  return {
    title: '资产',
    reference:
      'an asset by <category>:<name>; scope says how it is used, as a capability the session gets or as an object to manage: {"kind":"asset","identity":"skill:brand-voice","scope":{"as":"capability"}}',
    resolve: async (ref, asker) => resolved(await lookAt(ports, ref, asker), ref),
    availability: async (ref, asker) => available(await lookAt(ports, ref, asker)),
    async operations(ref) {
      const target = targetOf(ref)
      if (target === null) return { state: 'unsupported', reason: NOT_FOUND }
      return target.as === 'object'
        ? { state: 'supported', value: extensionOperations(target.capability) }
        : { state: 'unsupported', reason: 'held as a capability: it is used, not managed, here' }
    },
    changes: async () => ({ state: 'query-only', how: 'show reads it again' }),
    async contributes(ref) {
      const target = targetOf(ref)
      if (target === null || target.as === 'object') return NO_CONTRIBUTION
      return {
        roots: [],
        layer: [{ key: `asset:${ref.identity}`, source: { kind: 'asset', asset: ref.identity } }],
      }
    },
    async settle(ref, event, _drb, asker) {
      return event === 'wake'
        ? settledOnWake(available(await lookAt(ports, ref, asker)))
        : { state: 'done' }
    },
  }
}
