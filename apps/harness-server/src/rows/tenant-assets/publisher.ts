import { UNKNOWN_PUBLISHER, type Publisher } from '@omne-harness/assets'
import { standingPrincipalRef } from '@omne-harness/identity'
import { classify } from '../authorization/principals.ts'

/** Who publishes, from the principal the publish was admitted for: a person's login, or an agent's session work; else not known. */
export function publisherOf(principal: unknown): Publisher {
  const classified = classify(principal)
  if (classified === null || classified.column === 'system') return UNKNOWN_PUBLISHER
  const ref = standingPrincipalRef(classified.principal)
  if (classified.column === 'login') return { kind: 'person', principal: ref }
  return { kind: 'agent', principal: ref, session: classified.principal.work.work }
}
