import { Context } from '@deepseek-ai/cordis'
import type { IdentityGovernance } from '@omne-harness/identity'
import {
  IdentityGovernanceService,
  IdentityOperationsService,
  identityGovernanceKey,
  OutsideAccountsService,
  outsideAccountsKey,
  identityOperationsKey,
} from '@omne-harness/identity/cordis'
import {
  inProcessIdentity,
  inProcessIdentityOperations,
  type IdentityContractProviderOptions,
  type IdentityGovernanceContractProviderOptions,
} from '@omne-harness/identity/testing'

export async function installOperations(options: IdentityContractProviderOptions) {
  const delegate = inProcessIdentityOperations(options)
  class Operations extends IdentityOperationsService {
    readonly registerAndActivate = delegate.registerAndActivate
    readonly issueLogin = delegate.issueLogin
    readonly recognizeLogin = delegate.recognizeLogin
  }
  const ctx = new Context()
  const fiber = await ctx.plugin(Operations)
  const operations = ctx.get(identityOperationsKey)
  if (operations === undefined) {
    await fiber.dispose()
    throw new Error('identity operations not registered')
  }
  return { ctx, operations, dispose: () => fiber.dispose() }
}

export async function installGovernance(options: IdentityGovernanceContractProviderOptions) {
  const double = inProcessIdentity(options)
  const delegate: IdentityGovernance = double.governance
  class Governance extends IdentityGovernanceService {
    readonly createOrganization = delegate.createOrganization
    readonly queryCreateOrganization = delegate.queryCreateOrganization
    readonly issueMemberInvitation = delegate.issueMemberInvitation
    readonly acceptMemberInvitation = delegate.acceptMemberInvitation
    readonly rejectMemberInvitation = delegate.rejectMemberInvitation
    readonly withdrawMemberInvitation = delegate.withdrawMemberInvitation
    readonly queryInvitation = delegate.queryInvitation
    readonly queryReceivedInvitations = delegate.queryReceivedInvitations
    readonly queryIssuedInvitations = delegate.queryIssuedInvitations
    readonly queryOwnMemberships = delegate.queryOwnMemberships
    readonly queryOrganizationMembers = delegate.queryOrganizationMembers
    readonly leaveOrganization = delegate.leaveOrganization
    readonly removeMember = delegate.removeMember
    readonly changeMemberRole = delegate.changeMemberRole
    readonly switchCurrentTenant = delegate.switchCurrentTenant
    readonly queryCurrentTenant = delegate.queryCurrentTenant
    readonly readAccountPreference = delegate.readAccountPreference
    readonly writeAccountPreference = delegate.writeAccountPreference
    readonly delegateLogin = delegate.delegateLogin
    readonly revokeLogin = delegate.revokeLogin
    readonly queryOwnValidLogins = delegate.queryOwnValidLogins
    readonly reportBusinessAccess = delegate.reportBusinessAccess
  }
  const there = double.outside
  class Outside extends OutsideAccountsService {
    readonly begin = there.begin
    readonly complete = there.complete
    readonly recognize = there.recognize
    readonly accountOf = there.accountOf
    readonly list = there.list
    readonly spoil = there.spoil
    readonly remove = there.remove
  }
  const ctx = new Context()
  const fibers = [await ctx.plugin(Governance), await ctx.plugin(Outside)]
  const dispose = async () => {
    await Promise.all(fibers.map(fiber => fiber.dispose()))
  }
  const governance = ctx.get(identityGovernanceKey)
  const outside = ctx.get(outsideAccountsKey)
  if (governance === undefined || outside === undefined) {
    await dispose()
    throw new Error('identity governance not registered')
  }
  return { ctx, operations: double.operations, governance, outside, dispose }
}
