import type { Context } from '@deepseek-ai/cordis'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import type { PersonStanding } from '@omne-harness/tool-definitions/authoring'
import { conditionsIn, type SessionCommandReads } from '../../entry/command-conditions.ts'
import { sessionCommandReadsOf } from '../../entry/session-interaction.ts'
import type { SessionScopeOwnershipSource } from '../../entry/session-scope-source.ts'
import { publishedViewReadsOf } from '../session-ad03/published-view.ts'
import type { ReleaseCall } from '../tool-bindings/companion.ts'
import { toolHitlHolder } from './holder.ts'

export type PersonStandingInput = Readonly<{
  tenant: TenantId
  principal: unknown
  scope: ScopeRef
  owners: SessionScopeOwnershipSource | undefined
  commands: SessionCommandReads
}>

/** Whether a person can be asked now in the session a scope belongs to. */
export async function personStanding(input: PersonStandingInput): Promise<PersonStanding> {
  const owner = await input.owners?.lookup(input.scope)
  if (owner?.kind !== 'bound') return owner?.kind === 'unbound' ? 'cannot-ask' : 'unavailable'
  if (!tenantEquals(owner.tenant, input.tenant)) return 'cannot-ask'
  const access = { principal: input.principal, tenant: input.tenant, session: owner.session }
  const answers = await conditionsIn(input.commands, access)('person-answers')
  if (answers.kind === 'unreadable') return 'unavailable'
  return answers.shut.length === 0 ? 'can-ask' : 'cannot-ask'
}

// The services of the tree are taken at each call.
export const personStandingOf = (ctx: Context, call: ReleaseCall): Promise<PersonStanding> =>
  personStanding({
    tenant: call.tenant,
    principal: call.principal,
    scope: call.request.requesterScope,
    owners: toolHitlHolder(ctx).scopeOwners(),
    commands: sessionCommandReadsOf(ctx, publishedViewReadsOf),
  })
