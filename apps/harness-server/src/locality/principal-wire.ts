import type { PrincipalIssuer, PrincipalVerifier, SystemPrincipal } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'

export type PackedPrincipal =
  | Readonly<{ kind: 'system'; component: string }>
  | Readonly<{
      kind: 'acting-for-tenant'
      component: string
      tenant: string
      owner: string
      work: string
    }>

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

export async function packVerifiedPrincipal(
  verifier: PrincipalVerifier | undefined,
  principal: unknown,
): Promise<PackedPrincipal | 'denied' | 'unavailable'> {
  if (verifier === undefined) return 'unavailable'
  let checked: Awaited<ReturnType<PrincipalVerifier['verify']>>
  try {
    checked = await verifier.verify(principal)
  } catch {
    return 'unavailable'
  }
  if (checked.kind === 'unavailable') return 'unavailable'
  if (checked.kind !== 'verified') return 'denied'
  const verified = checked.principal
  if (verified.kind === 'system') {
    return { kind: 'system', component: verified.component }
  }
  const encoded = tenantCodec.encode(verified.tenant)
  if (!encoded.ok) return 'denied'
  return {
    kind: 'acting-for-tenant',
    component: verified.actor.component,
    tenant: encoded.value,
    owner: verified.work.owner,
    work: verified.work.work,
  }
}

function issueSystemActor(issuer: PrincipalIssuer, component: string): SystemPrincipal | undefined {
  const issued = issuer.issueSystem({ component })
  return 'ok' in issued ? issued.ok : undefined
}

export function isPackedPrincipal(raw: unknown): raw is PackedPrincipal {
  if (!isRecord(raw)) return false
  if (raw['kind'] === 'system') return nonEmptyText(raw['component'])
  if (raw['kind'] === 'acting-for-tenant') {
    return (
      nonEmptyText(raw['component']) &&
      nonEmptyText(raw['tenant']) &&
      nonEmptyText(raw['owner']) &&
      nonEmptyText(raw['work'])
    )
  }
  return false
}

export function unpackVerifiedPrincipal(
  issuer: PrincipalIssuer | undefined,
  raw: unknown,
): unknown | undefined {
  if (issuer === undefined || !isPackedPrincipal(raw)) return undefined
  const actor = issueSystemActor(issuer, raw.component)
  if (actor === undefined) return undefined
  if (raw.kind === 'system') return actor
  const tenant = tenantCodec.parse(raw.tenant)
  if (!tenant.ok) return undefined
  const issued = issuer.issueActingForTenant({
    actor,
    tenant: tenant.value,
    work: { owner: raw.owner, work: raw.work },
  })
  return 'ok' in issued ? issued.ok : undefined
}
