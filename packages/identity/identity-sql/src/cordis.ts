import type { Context } from '@deepseek-ai/cordis'
import { randomBytes } from 'node:crypto'
import type {
  IdentityGovernance,
  IdentityGovernanceRecovery,
  StandingReservations,
  IdentityOperations,
  OutsideAccounts,
  TenantStandingSource,
} from '@omne-harness/identity'
import {
  IdentityGovernanceService,
  IdentityGovernanceRecoveryService,
  StandingReservationsService,
  standingDestinationResolverKey,
  principalVerifierKey,
  IdentityOperationsService,
  OutsideAccountsService,
  TenantStandingSourceService,
  identityClockKey,
} from '@omne-harness/identity/cordis'
import { definePlugin, type StandardSchema } from '@omne-harness/kernel-basis/cordis'
import { openScrypt, SCRYPT_PROFILE } from '@omne-harness/scrypt'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { registerKnown, registrationText } from '@omne-harness/sql-contract/register'
import {
  constantInvitationTerms,
  constantLoginTerms,
  parseIdentitySqlConfig,
  type IdentitySqlConfig,
} from './config.ts'
import { identitySqlRegistration } from './materials.ts'
import { createIdentitySql } from './provider.ts'

class IdentitySqlOperationsService extends IdentityOperationsService {
  readonly registerAndActivate: IdentityOperations['registerAndActivate']
  readonly issueLogin: IdentityOperations['issueLogin']
  readonly recognizeLogin: IdentityOperations['recognizeLogin']

  constructor(ctx: Context, operations: IdentityOperations) {
    super(ctx)
    this.registerAndActivate = input => operations.registerAndActivate(input)
    this.issueLogin = input => operations.issueLogin(input)
    this.recognizeLogin = input => operations.recognizeLogin(input)
  }
}

class IdentitySqlStandingService extends TenantStandingSourceService {
  readonly read: TenantStandingSource['read']

  constructor(ctx: Context, standing: TenantStandingSource) {
    super(ctx)
    this.read = input => standing.read(input)
  }
}

class IdentitySqlGovernanceService extends IdentityGovernanceService {
  readonly createOrganization: IdentityGovernance['createOrganization']
  readonly queryCreateOrganization: IdentityGovernance['queryCreateOrganization']
  readonly issueMemberInvitation: IdentityGovernance['issueMemberInvitation']
  readonly acceptMemberInvitation: IdentityGovernance['acceptMemberInvitation']
  readonly rejectMemberInvitation: IdentityGovernance['rejectMemberInvitation']
  readonly withdrawMemberInvitation: IdentityGovernance['withdrawMemberInvitation']
  readonly queryInvitation: IdentityGovernance['queryInvitation']
  readonly queryReceivedInvitations: IdentityGovernance['queryReceivedInvitations']
  readonly queryIssuedInvitations: IdentityGovernance['queryIssuedInvitations']
  readonly queryOwnMemberships: IdentityGovernance['queryOwnMemberships']
  readonly queryOrganizationMembers: IdentityGovernance['queryOrganizationMembers']
  readonly leaveOrganization: IdentityGovernance['leaveOrganization']
  readonly removeMember: IdentityGovernance['removeMember']
  readonly changeMemberRole: IdentityGovernance['changeMemberRole']
  readonly switchCurrentTenant: IdentityGovernance['switchCurrentTenant']
  readonly queryCurrentTenant: IdentityGovernance['queryCurrentTenant']
  readonly readAccountPreference: IdentityGovernance['readAccountPreference']
  readonly writeAccountPreference: IdentityGovernance['writeAccountPreference']
  readonly delegateLogin: IdentityGovernance['delegateLogin']
  readonly revokeLogin: IdentityGovernance['revokeLogin']
  readonly queryOwnValidLogins: IdentityGovernance['queryOwnValidLogins']
  readonly reportBusinessAccess: IdentityGovernance['reportBusinessAccess']

  constructor(ctx: Context, governance: IdentityGovernance) {
    super(ctx)
    this.createOrganization = input => governance.createOrganization(input)
    this.queryCreateOrganization = input => governance.queryCreateOrganization(input)
    this.issueMemberInvitation = input => governance.issueMemberInvitation(input)
    this.acceptMemberInvitation = input => governance.acceptMemberInvitation(input)
    this.rejectMemberInvitation = input => governance.rejectMemberInvitation(input)
    this.withdrawMemberInvitation = input => governance.withdrawMemberInvitation(input)
    this.queryInvitation = input => governance.queryInvitation(input)
    this.queryReceivedInvitations = input => governance.queryReceivedInvitations(input)
    this.queryIssuedInvitations = input => governance.queryIssuedInvitations(input)
    this.queryOwnMemberships = input => governance.queryOwnMemberships(input)
    this.queryOrganizationMembers = input => governance.queryOrganizationMembers(input)
    this.leaveOrganization = input => governance.leaveOrganization(input)
    this.removeMember = input => governance.removeMember(input)
    this.changeMemberRole = input => governance.changeMemberRole(input)
    this.switchCurrentTenant = input => governance.switchCurrentTenant(input)
    this.queryCurrentTenant = input => governance.queryCurrentTenant(input)
    this.readAccountPreference = input => governance.readAccountPreference(input)
    this.writeAccountPreference = input => governance.writeAccountPreference(input)
    this.delegateLogin = input => governance.delegateLogin(input)
    this.revokeLogin = input => governance.revokeLogin(input)
    this.queryOwnValidLogins = input => governance.queryOwnValidLogins(input)
    this.reportBusinessAccess = input => governance.reportBusinessAccess(input)
  }
}

class SqlOutsideAccountsService extends OutsideAccountsService {
  readonly begin: OutsideAccounts['begin']
  readonly complete: OutsideAccounts['complete']
  readonly spoil: OutsideAccounts['spoil']
  readonly recognize: OutsideAccounts['recognize']
  readonly accountOf: OutsideAccounts['accountOf']
  readonly list: OutsideAccounts['list']
  readonly remove: OutsideAccounts['remove']
  constructor(ctx: Context, outside: OutsideAccounts) {
    super(ctx)
    this.begin = input => outside.begin(input)
    this.complete = input => outside.complete(input)
    this.spoil = input => outside.spoil(input)
    this.recognize = input => outside.recognize(input)
    this.accountOf = input => outside.accountOf(input)
    this.list = input => outside.list(input)
    this.remove = input => outside.remove(input)
  }
}

class SqlReservationsService extends StandingReservationsService {
  readonly observe: StandingReservations['observe']
  readonly reserve: StandingReservations['reserve']
  readonly settle: StandingReservations['settle']
  readonly release: StandingReservations['release']
  readonly recover: StandingReservations['recover']
  constructor(ctx: Context, port: StandingReservations) {
    super(ctx)
    this.observe = request => port.observe(request)
    this.reserve = input => port.reserve(input)
    this.settle = request => port.settle(request)
    this.release = request => port.release(request)
    this.recover = input => port.recover(input)
  }
}

class SqlGovernanceRecoveryService extends IdentityGovernanceRecoveryService {
  readonly resume: IdentityGovernanceRecovery['resume']
  readonly recover: IdentityGovernanceRecovery['recover']
  constructor(ctx: Context, port: IdentityGovernanceRecovery) {
    super(ctx)
    this.resume = input => port.resume(input)
    this.recover = input => port.recover(input)
  }
}

const configSchema: StandardSchema<IdentitySqlConfig> = {
  '~standard': {
    version: 1,
    vendor: 'omne-harness-identity-sql',
    validate(value: unknown) {
      const judged = parseIdentitySqlConfig(value)
      if (judged.kind === 'valid') return { value: judged.config }
      return {
        issues: judged.problems.map(problem => ({ message: `${problem.field}: ${problem.rule}` })),
      }
    },
  },
}

export const IdentitySqlPlugin = definePlugin({
  name: 'identity-sql',
  Config: configSchema,
  inject: [storageKey, identityClockKey],
  async apply(ctx, config) {
    const judged = parseIdentitySqlConfig(config)
    if (judged.kind !== 'valid') throw new Error('identity-sql configuration rejected')
    const storage = ctx.storage
    const clock = ctx.identityClock
    const opened = openScrypt(SCRYPT_PROFILE)
    if (!opened.ok) throw new Error(`scrypt profile rejected: ${opened.code}`)
    const scrypt = opened.module
    const fail = async (message: string): Promise<never> => {
      await scrypt.close()
      throw new Error(message)
    }
    const decoy = scrypt.derive(randomBytes(32).toString('base64url'), () => ({ ok: true }))
    if (!('done' in decoy)) return fail(`decoy-derive-failed:${decoy.code}`)
    const derived = await decoy.done
    if (derived.code !== 'material') return fail(`decoy-derive-failed:${derived.code}`)
    const registered = await registerKnown(storage, identitySqlRegistration())
    if (registered.kind !== 'registered')
      return fail(`identity combination not registered: ${registrationText(registered)}`)
    const provider = createIdentitySql({
      storage,
      ...(storage.position === undefined ? {} : { position: storage.position }),
      clock,
      terms: constantLoginTerms(judged.terms),
      accessRefreshGranularity: judged.accessRefreshGranularity,
      invitationTerms: constantInvitationTerms(judged.invitationTerms),
      bindingTerms: judged.bindingTerms,
      scrypt,
      decoyMaterial: derived.material,
      principalVerifier: {
        async verify(value) {
          const verifier = ctx.get(principalVerifierKey)
          return verifier === undefined
            ? { kind: 'unavailable', diagnostic: 'principal-verifier-missing' }
            : verifier.verify(value)
        },
      },
      destinationResolver: {
        async seal(reservation) {
          const resolver = ctx.get(standingDestinationResolverKey)
          return resolver === undefined
            ? { kind: 'unavailable', diagnostic: 'destination-resolver-missing' }
            : resolver.seal(reservation)
        },
      },
    })
    new IdentitySqlOperationsService(ctx, provider.operations)
    new IdentitySqlStandingService(ctx, provider.standing)
    new IdentitySqlGovernanceService(ctx, provider.governance)
    new SqlOutsideAccountsService(ctx, provider.outside)
    new SqlReservationsService(ctx, provider.reservations)
    new SqlGovernanceRecoveryService(ctx, provider.governanceRecovery)
    // One effect, so the order holds: stop new calls first, then wait for scrypt to finish.
    ctx.effect(() => async () => {
      provider.stop()
      await scrypt.close()
    })
  },
})
