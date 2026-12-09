import { z } from 'zod'
import {
  GovernanceContributionRefSchema,
  type GovernanceContributionRef,
} from '@omne-harness/governance-contract'

/** The lease of a contribution that registered one declaration; any other count is a broken fixture. */
export function leaseOf(
  registered: Readonly<{ contributions: readonly { contribution: GovernanceContributionRef }[] }>,
): GovernanceContributionRef {
  const [only, ...more] = registered.contributions
  if (only === undefined || more.length > 0) throw new Error('expected exactly one lease')
  return only.contribution
}

const registered = z.object({
  kind: z.literal('registered'),
  contributions: z.array(z.object({ contribution: GovernanceContributionRefSchema })),
})
/** The same lease, read from the result an operation record keeps. */
export const registeredLease = (result: unknown) => leaseOf(registered.parse(result))
