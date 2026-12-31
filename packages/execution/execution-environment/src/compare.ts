import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import {
  filesScopeKey,
  type EnvironmentBinding,
  type FilesScope,
  type OpenedDestination,
  type OriginalAcquisition,
  type Placement,
} from '@omne-harness/execution-environment-contract'

export function sameScope(left: ScopeRef | undefined, right: ScopeRef | undefined): boolean {
  return left?.ref === right?.ref
}

export function sameBinding(left: EnvironmentBinding, right: EnvironmentBinding): boolean {
  switch (left.kind) {
    case 'host_machine':
      return right.kind === 'host_machine'
    case 'stateless_sandbox':
      return (
        right.kind === 'stateless_sandbox' &&
        left.origin === right.origin &&
        sameScope(left.scope, right.scope)
      )
    case 'session_sandbox':
      return right.kind === 'session_sandbox' && sameScope(left.scope, right.scope)
    case 'tenant_sandbox':
      return right.kind === 'tenant_sandbox' && tenantEquals(left.tenant, right.tenant)
    default: {
      const exhaustive: never = left
      return exhaustive
    }
  }
}

export function sameSet(left: readonly string[], right: readonly string[]): boolean {
  const leftSet = new Set(left)
  const rightSet = new Set(right)
  return leftSet.size === rightSet.size && [...leftSet].every(key => rightSet.has(key))
}

/** Copies a scope chain into owned data before the first await. A cycle ends the copy. */
export function copyScope(scope: ScopeRef, seen = new Set<object>()): ScopeRef {
  seen.add(scope)
  const parent = scope.parent
  if (parent === undefined || seen.has(parent)) return Object.freeze({ ref: scope.ref })
  return Object.freeze({ ref: scope.ref, parent: copyScope(parent, seen) })
}

function scopeChain(scope: ScopeRef | undefined): readonly string[] {
  const refs: string[] = []
  const seen = new Set<object>()
  for (let s = scope; s && !seen.has(s); s = s.parent) {
    seen.add(s)
    refs.push(s.ref)
  }
  return refs
}

export function tenantText(tenant: TenantId): string | undefined {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : undefined
}

function bindingFacts(binding: EnvironmentBinding): readonly unknown[] {
  switch (binding.kind) {
    case 'host_machine':
      return [binding.kind]
    case 'stateless_sandbox':
      return [binding.kind, binding.origin, scopeChain(binding.scope)]
    case 'session_sandbox':
      return [binding.kind, scopeChain(binding.scope)]
    case 'tenant_sandbox':
      return [binding.kind, tenantText(binding.tenant) ?? null]
    default: {
      const exhaustive: never = binding
      return exhaustive
    }
  }
}

export function fingerprint(original: OriginalAcquisition): string {
  const p = original.placement
  return JSON.stringify([
    p.quotaDomain,
    original.origin,
    scopeChain(original.scope),
    scopeChain(original.retentionScope),
    bindingFacts(p.binding),
    [p.provider.name, p.provider.generation, p.provider.version],
    p.continuity,
    [...new Set(p.requirement.facilities)].sort(),
    [...new Set(p.requirement.isolation)].sort(),
    p.requirement.allowedBindings.map(bindingFacts),
    filesScopeKey(p.filesScope),
    original.opened?.map(({ destination, by }) => [destination.key, by.because, by.only]),
  ])
}

/** The placement on a matched provider, with the files scope the integrator gave for it, if any. */
export function placementOn(
  wanted: Readonly<{ requirement: Placement['requirement']; filesScope: FilesScope | undefined }>,
  binding: EnvironmentBinding,
  identity: Placement['provider'],
  provider: Pick<Placement, 'continuity' | 'quotaDomain'>,
): Placement {
  const { requirement, filesScope } = wanted
  return Object.freeze({
    kind: 'placement',
    requirement,
    binding,
    provider: identity,
    continuity: provider.continuity,
    quotaDomain: provider.quotaDomain,
    ...(filesScope === undefined ? {} : { filesScope: Object.freeze({ ...filesScope }) }),
  })
}

/** Copies the data of a placement before the first await; tenant values keep their minted identity. */
export function copyPlacement(placement: Placement): Placement {
  const copyBinding = (binding: EnvironmentBinding): EnvironmentBinding => {
    switch (binding.kind) {
      case 'host_machine':
        return Object.freeze({ kind: binding.kind })
      case 'stateless_sandbox':
        return Object.freeze({
          kind: binding.kind,
          origin: binding.origin,
          scope: copyScope(binding.scope),
        })
      case 'session_sandbox':
        return Object.freeze({ kind: binding.kind, scope: copyScope(binding.scope) })
      case 'tenant_sandbox':
        return Object.freeze({ kind: binding.kind, tenant: binding.tenant })
      default: {
        const exhaustive: never = binding
        return exhaustive
      }
    }
  }
  return Object.freeze({
    kind: 'placement',
    requirement: Object.freeze({
      allowedBindings: Object.freeze(placement.requirement.allowedBindings.map(copyBinding)),
      facilities: Object.freeze([...placement.requirement.facilities]),
      isolation: Object.freeze([...placement.requirement.isolation]),
    }),
    binding: copyBinding(placement.binding),
    provider: Object.freeze({ ...placement.provider }),
    continuity: Object.freeze({ ...placement.continuity }),
    quotaDomain: placement.quotaDomain,
    ...(placement.filesScope === undefined
      ? {}
      : { filesScope: Object.freeze({ ...placement.filesScope }) }),
  })
}

export function copyOriginal(original: OriginalAcquisition): OriginalAcquisition {
  return Object.freeze({
    tenant: original.tenant,
    acquisition: original.acquisition,
    origin: original.origin,
    scope: copyScope(original.scope),
    placement: copyPlacement(original.placement),
    ...(original.retentionScope === undefined
      ? {}
      : { retentionScope: copyScope(original.retentionScope) }),
    ...(original.opened === undefined ? {} : { opened: copyOpened(original.opened) }),
  })
}

export const copyOpened = (
  opened: readonly OpenedDestination[],
): NonNullable<OriginalAcquisition['opened']> =>
  Object.freeze(
    opened.map(({ destination, by }) =>
      Object.freeze({
        destination: Object.freeze({ ...destination }),
        by: Object.freeze({ ...by }),
      }),
    ),
  )
