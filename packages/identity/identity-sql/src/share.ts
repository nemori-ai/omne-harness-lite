import { sha256Hex } from './identifiers.ts'
import type { GovernanceReadInput, IdentityFacts } from './worker/schema.ts'

export const shareOf = (party: string): string => sha256Hex(party)

export function partyOfFacts(facts: IdentityFacts): string {
  if (facts.kind === 'register') return facts.loginIdentifier
  if (facts.kind === 'issue-login') return facts.tenantText
  if (facts.kind === 'spoil-code') return facts.codeDigest
  return facts.kind === 'complete-binding'
    ? JSON.stringify([facts.platform, facts.outside])
    : facts.login
}

export const partyOfGovernanceRead = (request: GovernanceReadInput): string =>
  'login' in request ? request.login : request.loginIdentifier
