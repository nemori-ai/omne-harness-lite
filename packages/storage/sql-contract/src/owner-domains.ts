import { sha256Hex, utf8Length } from './canonical.ts'
import { DOMAIN_BYTES } from './fields.ts'
import type { TenantDomainLookupResult } from './types.ts'

// The transaction domain of an owner is derived from its identity, not stored: the same owner always
// answers the same domain, so a retried operation keeps the identity it was accepted under.
function named(prefix: string, tenant: string, owner: string): string {
  const text = `${prefix}/${tenant}/${owner}`
  if (utf8Length(text) <= DOMAIN_BYTES) return text
  return `${prefix}/sha256-${sha256Hex(JSON.stringify([tenant, owner]))}`
}

/** `session/<tenant>/<session>`, or its digest when the pair does not fit a domain name. */
export function sessionDomainOf(tenant: string, session: string): string {
  if (tenant.length === 0 || session.length === 0) throw new TypeError('a domain needs an owner')
  return named('session', tenant, session)
}

/** `slot/<tenant>/<slot>`, or its digest when the pair does not fit a domain name. */
export function slotDomainOf(tenant: string, slot: string): string {
  if (tenant.length === 0 || slot.length === 0) throw new TypeError('a domain needs an owner')
  return named('slot', tenant, slot)
}

/** A domain whose commits are synced when asked, not at every commit: one owner's own facts. */
export function isOwnerDomain(domain: string): boolean {
  return domain.startsWith('session/') || domain.startsWith('slot/')
}

export function isSessionDomain(domain: string): boolean {
  return domain.startsWith('session/')
}

/** Where the facts of one owner live, asked by that owner's storage before every commit and read. */
export interface OwnerDomainAccess {
  session(input: Readonly<{ tenant: string; session: string }>): Promise<TenantDomainLookupResult>
  slot(input: Readonly<{ tenant: string; slot: string }>): Promise<TenantDomainLookupResult>
}
