import type { Access, TenantId } from '@omne-harness/legal-identity'
import { currentHeldTool } from '../tool-host/held-current.ts'
import { rememberAdmittedTarget } from './admitted-targets.ts'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import {
  referenceAdmissionCheck,
  referenceSystemActionAuthorization,
  type SystemActionAuthorization,
} from '@omne-harness/authorization'
import {
  ActionAdmissionService,
  AgentAccessCheckService,
  agentAccessCheckKey,
  agentActionAdmissionKey,
  agentDecisionCardsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { ActionAdmission, AgentAccessCheck } from '@omne-harness/agent-contract'
import { actionReviewerKey } from '@omne-harness/authorization-cordis-contract/cordis'
import type { IdentityClock, PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import {
  identityClockKey,
  identityGovernanceKey,
  principalVerifierKey,
  tenantStandingKey,
} from '@omne-harness/identity/cordis'
import {
  SessionAccessCheckService,
  sessionAccessCheckKey,
} from '@omne-harness/session-cordis-contract/cordis'
import type { SessionAccessCheck } from '@omne-harness/session-contract'
import { defineRow } from '../../row.ts'
import {
  createActionAdmission,
  createAgentAccessCheck,
  createSessionAccessCheck,
  type AccessPorts,
} from './adapters.ts'
import { grantClockOf, tightenMaintenanceGrants } from './grant-tightening.ts'
import { releaseMaintenanceGrants } from './grants.ts'
import { toolPlacesOf } from '../tool-runtime/tool-places.ts'
import { rowGrantInstalled } from './row-grants.ts'
import {
  SystemActionAuthorizationService,
  systemActionAuthorizationKey,
} from './system-action-service.ts'
import { authorizationConfig, type ActionRules } from './action-rules.ts'
import { sessionAuthorizationWriter } from './session-authorization-writer.ts'
import { sessionDenialsOf } from './session-denials-row.ts'
import { createTenantPicks } from './tenant-picks.ts'
import { tenantPermissionDeclarations } from '../../entry/permission-declarations.ts'
import { tenantSettingsKey } from '../governance/tenant-settings-service.ts'
import { SessionActionStanding, sessionActionStandingKey } from './action-standing.ts'
import { fileReadingOf, SessionFileReading, sessionFileReadingKey } from './file-reading.ts'
import { currentPermissionOf } from './current-permission.ts'
import { reviewedBy, whileServing, type Reviewing } from './reviewing.ts'
import { isStopping } from '../../entry/stopping.ts'
import { runTimeOf } from '../../entry/time.ts'
import { toolCatalogKey, toolReleaseDetailsKey } from '@omne-harness/tool-cordis-contract/cordis'
import {
  createToolActionResolution,
  createToolCallLabeling,
} from '../../entry/tool-action-resolution.ts'
import { sourcedEntriesOf } from '../../entry/tool-entry-sources.ts'
import { releaseOf } from '../../entry/tool-release.ts'
import { officialReleasedSettings, officialRules } from '../../official-declared.ts'
import { argumentsCheckOf } from '../tool-bindings/arguments-check.ts'
import { releaseCatalogViewOf } from '../tool-bindings/catalog-view.ts'

class SessionAccessCheckImpl extends SessionAccessCheckService<unknown> {
  readonly check: SessionAccessCheck<unknown>['check']
  constructor(ctx: Context, delegate: SessionAccessCheck<unknown>) {
    super(ctx)
    this.check = input => delegate.check(input)
  }
}

class AgentAccessCheckImpl extends AgentAccessCheckService<unknown> {
  readonly check: AgentAccessCheck<unknown>['check']
  constructor(ctx: Context, delegate: AgentAccessCheck<unknown>) {
    super(ctx)
    this.check = input => delegate.check(input)
  }
}

class ActionAdmissionImpl extends ActionAdmissionService<unknown> {
  readonly admit: ActionAdmission<unknown>['admit']
  constructor(ctx: Context, delegate: ActionAdmission<unknown>) {
    super(ctx)
    this.admit = input => delegate.admit(input)
  }
}

class SystemActionAuthorizationImpl extends SystemActionAuthorizationService {
  readonly check: SystemActionAuthorization['check']
  constructor(ctx: Context, delegate: SystemActionAuthorization, active: () => boolean) {
    super(ctx)
    this.check = input =>
      active()
        ? delegate.check(input)
        : Promise.resolve(
            Object.freeze({
              kind: 'unavailable' as const,
              diagnostic: 'the authorization row has stopped',
            }),
          )
  }
}

function portsOf(ctx: Context, grants: ReturnType<typeof releaseMaintenanceGrants>): AccessPorts {
  const verifier: PrincipalVerifier = { verify: value => ctx.principalVerifier.verify(value) }
  const standing: TenantStandingSource = { read: input => ctx.tenantStanding.read(input) }
  const clock: IdentityClock = { now: () => ctx.identityClock.now() }
  return Object.freeze({
    admission: referenceAdmissionCheck({ verifier, standing, permits: null }),
    login: { queryCurrentTenant: input => ctx.identityGovernance.queryCurrentTenant(input) },
    cards: () => ctx.get(agentDecisionCardsKey, false),
    releasedSettings: officialReleasedSettings(),
    systemActions: referenceSystemActionAuthorization({
      verifier,
      grants,
      clock: grantClockOf(clock),
    }),
  })
}

/** The deployment's rules, and those it wrote where it lists the official Plugins. Its own rule of an id goes first. */
function withOfficialRules(own: ActionRules | undefined): ActionRules | undefined {
  if (own === undefined) return undefined
  const added = officialRules().filter(({ id }) => !own.rules.some(rule => rule.id === id))
  return { ...own, rules: [...own.rules, ...added] }
}

const plugin: Plugin.Object = {
  name: 'authorization',
  inject: [principalVerifierKey, tenantStandingKey, identityClockKey, identityGovernanceKey],
  Config: authorizationConfig,
  apply(ctx: Context, config: unknown) {
    const { actionRules: own, maintenanceGrants } = authorizationConfig.parse(config)
    const actionRules = withOfficialRules(own)
    const grants = releaseMaintenanceGrants(tightenMaintenanceGrants(maintenanceGrants), holder =>
      rowGrantInstalled(ctx, holder),
    )
    let active = true
    ctx.effect(
      () => () => {
        active = false
      },
      'authorization.active',
    )
    const ports = portsOf(ctx, grants)
    const permission = currentPermissionOf(ctx)
    const forwarding = {
      release: () => releaseOf(ctx),
      catalog: () => ctx.get(toolCatalogKey, false),
      view: () => releaseCatalogViewOf(ctx),
      held: (access: Access<unknown>, name: string) => currentHeldTool(ctx, access, name),
      sourced: () => sourcedEntriesOf(ctx),
      places: toolPlacesOf(ctx),
    }
    const checkArguments = argumentsCheckOf(ctx)
    const resolution = createToolActionResolution({ ...forwarding, checkArguments })
    const labeling = createToolCallLabeling({
      ...forwarding,
      details: () => ctx.get(toolReleaseDetailsKey, false),
    })
    const authorizations = sessionAuthorizationWriter(ctx)
    const picks = createTenantPicks({
      declarations: tenant => tenantPermissionDeclarations(ctx, tenant),
      settings: () => ctx.get(tenantSettingsKey, false),
    })
    const denials = sessionDenialsOf(ctx)
    const reviewing: Reviewing = {
      reviewed: input => labeling.reviewed(input),
      ask: subject =>
        whileServing(
          () => isStopping(ctx),
          () => reviewedBy(ctx.get(actionReviewerKey, false)?.current(), subject, runTimeOf(ctx)),
        ),
    }
    const readPermission = () => (active ? permission : undefined)
    new SystemActionAuthorizationImpl(ctx, ports.systemActions, () => active)
    const standingPorts = {
      ...forwarding,
      rules: actionRules,
      admission: ports.admission,
      permission,
      // Its askers name a kind of doing, and need not know how a call of it is written out.
      resolution: createToolActionResolution(forwarding),
      targets: labeling,
      declarations: (tenant: TenantId) => tenantPermissionDeclarations(ctx, tenant),
    }
    const standing = new SessionActionStanding(ctx, standingPorts, reviewing.ask)
    new SessionFileReading(ctx, fileReadingOf(standing.of))
    new SessionAccessCheckImpl(ctx, createSessionAccessCheck(ports))
    new AgentAccessCheckImpl(ctx, createAgentAccessCheck(ports))
    new ActionAdmissionImpl(
      ctx,
      createActionAdmission({
        actionRules,
        warn: line => ctx.logger('authorization').warn(line),
        readAdmission: () => (active ? ports.admission : undefined),
        readPermission,
        readResolution: () => (active ? resolution : undefined),
        readLabeling: () => (active ? labeling : undefined),
        readTargets: () => (active ? labeling : undefined),
        readAuthorizations: () => (active ? authorizations : undefined),
        readPicks: () => (active ? picks : undefined),
        readReviewing: () => (active ? reviewing : undefined),
        readDenials: () => (active ? denials : undefined),
        carried: (action, target) => rememberAdmittedTarget(ctx, action, target),
      }),
    )
  },
}

export const authorization = defineRow({
  row: 'authorization',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      sessionAccessCheckKey,
      agentAccessCheckKey,
      agentActionAdmissionKey,
      systemActionAuthorizationKey,
      sessionFileReadingKey,
      sessionActionStandingKey,
    ],
    injects: [tenantStandingKey, principalVerifierKey, identityClockKey, identityGovernanceKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
