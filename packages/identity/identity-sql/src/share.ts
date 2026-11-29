import { sha256Hex } from './identifiers.ts'
import type { GovernanceReadInput, IdentityFacts } from './worker/schema.ts'

export const shareOf = (party: string): string => sha256Hex(party).slice(0, 32)

export function partyOfFacts(facts: IdentityFacts): string {
  if (facts.kind === 'register') return facts.loginIdentifier
  if (facts.kind === 'issue-login') return facts.tenantText
  return 'actingTenant' in facts ? facts.actingTenant : facts.login
}

export function partyOfGovernanceRead(request: GovernanceReadInput): string {
  if ('actingTenant' in request) return request.actingTenant
  return 'login' in request ? request.login : request.loginIdentifier
}
