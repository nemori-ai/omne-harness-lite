import { sha256Hex } from './identifiers.ts'
import type { GovernanceReadInput, IdentityFacts } from './worker/schema.ts'

export const shareOf = (party: string): string => sha256Hex(party).slice(0, 32)

export function partyOfFacts(facts: IdentityFacts): string {
  if (facts.kind === 'register') return facts.loginIdentifier
  return facts.kind === 'issue-login' ? facts.tenantText : facts.login
}

export const partyOfGovernanceRead = (request: GovernanceReadInput): string =>
  'login' in request ? request.login : request.loginIdentifier
