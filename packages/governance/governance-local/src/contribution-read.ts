import { z } from 'zod'
import {
  GovernanceContributionRefSchema,
  GovernanceIdSchema,
} from '@omne-harness/governance-contract'
import type { ReadHandlerModule } from '@omne-harness/sql-contract/worker'
import { equal, json, scopeKey } from './encoding.ts'
import { readScope } from './scope.ts'

export const CONTRIBUTION_HANDLER = {
  handler: 'governance.contribution-state',
  protocol: 'governance-contribution-state/2',
}
export const CONTRIBUTION_READ_LIMIT = 128
/** The leases of one registrar in one scope, read together and answered in their order. */
export const contributionReadSchema = z.strictObject({
  contributions: z.array(GovernanceContributionRefSchema).min(1).max(CONTRIBUTION_READ_LIMIT),
  principalRef: GovernanceIdSchema,
})
const stateSchema = z.enum(['active', 'closing', 'released'])
export const contributionReadingSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('found'),
    principalRef: GovernanceIdSchema,
    contributions: z.array(
      z.strictObject({ contribution: GovernanceContributionRefSchema, state: stateSchema }),
    ),
  }),
  z.strictObject({ kind: z.literal('denied') }),
])
export default {
  ...CONTRIBUTION_HANDLER,
  read(raw, port) {
    const input = contributionReadSchema.parse(raw)
    const [first] = input.contributions
    if (first === undefined || input.contributions.some(ref => !equal(ref.scope, first.scope)))
      return { kind: 'read', output: { kind: 'denied' } }
    const key = scopeKey(first.scope)
    const rows = input.contributions.flatMap(contribution => {
      const row = port.execute(
        'SELECT contributor_id,generation,registrar_ref,epoch,state FROM gc_contribution WHERE scope_key=? AND registration_id=? LIMIT 1',
        [key, contribution.registrationId],
      ).rows[0]
      const registered = [contribution.contributorId, contribution.generation, input.principalRef]
      return row && equal(row.slice(0, 3), registered)
        ? [{ contribution, epoch: row[3], state: stateSchema.parse(row[4]) }]
        : []
    })
    if (rows.length !== input.contributions.length)
      return { kind: 'read', output: { kind: 'denied' } }
    const current = readScope(port, first.scope)
    if (!current) throw new Error('Missing contribution scope')
    const contributions = rows.map(({ contribution, epoch, state }) => ({
      contribution,
      state: epoch === current.epoch ? state : 'released',
    }))
    return {
      kind: 'read',
      output: json({ kind: 'found', principalRef: input.principalRef, contributions }),
    }
  },
} satisfies ReadHandlerModule
