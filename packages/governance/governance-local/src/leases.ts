import type {
  GovernanceContributionRef,
  GovernanceDefinitionBundle,
  GovernanceOperationRef,
} from '@omne-harness/governance-contract'
import { digest } from './encoding.ts'
import type { StoredContribution } from './operation-schema.ts'

export type Lease = Readonly<{
  declaration: GovernanceDefinitionBundle
  contribution: GovernanceContributionRef
}>

/** Every lease one contribution registers, in the order of its declarations: the writer, the
 * recognition of the original result and the retirement all derive them here and nowhere else. */
export function leasesOf(operation: GovernanceOperationRef, command: StoredContribution): Lease[] {
  const lease = (declaration: GovernanceDefinitionBundle, identity: unknown): Lease => ({
    declaration,
    contribution: {
      scope: command.scope,
      contributorId: command.contributorId,
      generation: command.generation,
      registrationId: 'lease/' + digest(identity),
    },
  })
  if ('declaration' in command) return [lease(command.declaration, operation)]
  return command.declarations.map(declaration => {
    const { ownerId, definitionId, version } = declaration.reference
    return lease(declaration, { operation, declaration: { ownerId, definitionId, version } })
  })
}
