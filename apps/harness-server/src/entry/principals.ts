import type { Context } from '@deepseek-ai/cordis'
import {
  inProcessPrincipalAuthority,
  type ActingForTenantPrincipal,
  type IssueFailure,
  type Principal,
  type PrincipalIssuer,
  type PrincipalVerifier,
  type SystemPrincipal,
} from '@omne-harness/identity'
import {
  PrincipalIssuerService,
  PrincipalVerifierService,
  principalIssuerKey,
  principalVerifierKey,
} from '@omne-harness/identity/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import {
  SessionInternalPrincipalsService,
  sessionPrincipalsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  BROWSER_COMPONENT,
  COMPUTER_COMPONENT,
  DISPATCH_COMPONENT,
  DRB_COMPONENT,
  LIVE_COMPONENT,
  MODEL_TOOLS_COMPONENT,
  TOOL_OUTCOMES_COMPONENT,
  WORKSPACE_COMPONENT,
  NOTIFICATION_COMPONENT,
  SCHEDULE_COMPONENT,
  SESSION_MAINTAINER_COMPONENT,
} from '../rows/authorization/grants.ts'
import { SESSION_WORK_OWNER } from '../rows/authorization/principals.ts'
import {
  accountTextOf,
  PERSON_CALLS_COMPONENT,
  PERSON_CALLS_OWNER,
} from '../rows/tool-runtime/person-call.ts'
import {
  SEARCH_REWORDING_COMPONENT,
  SEARCH_REWORDING_WORK_OWNER,
  TRANSCRIPTION_COMPONENT,
  TRANSCRIPTION_WORK_OWNER,
} from '../model/principals.ts'
import { SESSION_WORK_COMPONENT } from '../rows/tool-runtime/session-work.ts'
import type { EntryEnv, EntryObjectModule } from '../types.ts'

export const MCP_NOTIFICATION_COMPONENT = 'mcp-notification'

export const ENTRY_COMPONENTS = Object.freeze({
  sessionCoordinator: 'sessionPrincipals.coordinator',
  sessionMaintainer: SESSION_MAINTAINER_COMPONENT,
  sessionWork: SESSION_WORK_COMPONENT,
  governanceDirectory: 'governanceDirectoryPrincipals',
  governanceInstallation: 'governanceInstallationPrincipals',
  sessionModes: 'sessionModesPrincipals',
  toolDecisions: 'toolDecisions',
  tenantScope: 'tenantScopePrincipals',
  transcription: TRANSCRIPTION_COMPONENT,
  searchRewording: SEARCH_REWORDING_COMPONENT,
  dispatch: DISPATCH_COMPONENT,
  schedule: SCHEDULE_COMPONENT,
  notification: NOTIFICATION_COMPONENT,
  drb: DRB_COMPONENT,
  modelTools: MODEL_TOOLS_COMPONENT,
  toolOutcomes: TOOL_OUTCOMES_COMPONENT,
  workspace: WORKSPACE_COMPONENT,
  live: LIVE_COMPONENT,
  browser: BROWSER_COMPONENT,
  computer: COMPUTER_COMPONENT,
  mcpNotification: MCP_NOTIFICATION_COMPONENT,
  personCalls: PERSON_CALLS_COMPONENT,
})

type EntryPrincipals = Readonly<{
  issuer: PrincipalIssuer
  verifier: PrincipalVerifier
  coordinator: SystemPrincipal
  maintainer: SystemPrincipal
  sessionWorkActor: SystemPrincipal
  governanceDirectoryActor: SystemPrincipal
  governanceInstallationActor: SystemPrincipal
  sessionModesActor: SystemPrincipal
  toolDecisionsActor: SystemPrincipal
  tenantScopeActor: SystemPrincipal
  transcriptionActor: SystemPrincipal
  searchRewordingActor: SystemPrincipal
  dispatchActor: SystemPrincipal
  scheduleActor: SystemPrincipal
  notificationActor: SystemPrincipal
  drbActor: SystemPrincipal
  modelToolsActor: SystemPrincipal
  toolOutcomesActor: SystemPrincipal
  workspaceActor: SystemPrincipal
  liveActor: SystemPrincipal
  browserActor: SystemPrincipal
  computerActor: SystemPrincipal
  mcpNotificationActor: SystemPrincipal
  personCallsActor: SystemPrincipal
}>

function issueSystem(issuer: PrincipalIssuer, component: string): SystemPrincipal {
  const issued = issuer.issueSystem({ component })
  if ('failure' in issued)
    throw new Error(
      `principals: the authority refused the entry component "${component}" (${issued.failure.field}: ${issued.failure.reason})`,
    )
  return issued.ok
}

function createEntryPrincipals(): EntryPrincipals {
  const { issuer, verifier } = inProcessPrincipalAuthority()
  return Object.freeze({
    issuer,
    verifier,
    coordinator: issueSystem(issuer, ENTRY_COMPONENTS.sessionCoordinator),
    maintainer: issueSystem(issuer, ENTRY_COMPONENTS.sessionMaintainer),
    sessionWorkActor: issueSystem(issuer, ENTRY_COMPONENTS.sessionWork),
    governanceDirectoryActor: issueSystem(issuer, ENTRY_COMPONENTS.governanceDirectory),
    governanceInstallationActor: issueSystem(issuer, ENTRY_COMPONENTS.governanceInstallation),
    sessionModesActor: issueSystem(issuer, ENTRY_COMPONENTS.sessionModes),
    toolDecisionsActor: issueSystem(issuer, ENTRY_COMPONENTS.toolDecisions),
    tenantScopeActor: issueSystem(issuer, ENTRY_COMPONENTS.tenantScope),
    transcriptionActor: issueSystem(issuer, ENTRY_COMPONENTS.transcription),
    searchRewordingActor: issueSystem(issuer, ENTRY_COMPONENTS.searchRewording),
    dispatchActor: issueSystem(issuer, ENTRY_COMPONENTS.dispatch),
    scheduleActor: issueSystem(issuer, ENTRY_COMPONENTS.schedule),
    notificationActor: issueSystem(issuer, ENTRY_COMPONENTS.notification),
    drbActor: issueSystem(issuer, ENTRY_COMPONENTS.drb),
    modelToolsActor: issueSystem(issuer, ENTRY_COMPONENTS.modelTools),
    toolOutcomesActor: issueSystem(issuer, ENTRY_COMPONENTS.toolOutcomes),
    workspaceActor: issueSystem(issuer, ENTRY_COMPONENTS.workspace),
    liveActor: issueSystem(issuer, ENTRY_COMPONENTS.live),
    browserActor: issueSystem(issuer, ENTRY_COMPONENTS.browser),
    computerActor: issueSystem(issuer, ENTRY_COMPONENTS.computer),
    mcpNotificationActor: issueSystem(issuer, ENTRY_COMPONENTS.mcpNotification),
    personCallsActor: issueSystem(issuer, ENTRY_COMPONENTS.personCalls),
  })
}

const PRINCIPALS = Symbol('harness-server/entry-principals')

function principalsOf(env: EntryEnv): EntryPrincipals {
  return env.once(PRINCIPALS, createEntryPrincipals)
}

export function verifierOf(env: EntryEnv): PrincipalVerifier {
  return principalsOf(env).verifier
}

export function governanceDirectoryIssuerOf(env: EntryEnv) {
  const { issuer, governanceDirectoryActor } = principalsOf(env)
  return (tenant: TenantId): ActingForTenantPrincipal | undefined => {
    const result = issuer.issueActingForTenant({
      actor: governanceDirectoryActor,
      tenant,
      work: { owner: 'harness.governance', work: 'directory' },
    })
    return 'ok' in result ? result.ok : undefined
  }
}

export function governanceInstallationIssuerOf(env: EntryEnv) {
  const { issuer, governanceInstallationActor } = principalsOf(env)
  return (tenant: TenantId): ActingForTenantPrincipal | undefined => {
    const result = issuer.issueActingForTenant({
      actor: governanceInstallationActor,
      tenant,
      work: { owner: 'harness.governance', work: 'installation' },
    })
    return 'ok' in result ? result.ok : undefined
  }
}

export const SESSION_MODES_WORK = Object.freeze({ owner: 'harness.session-context', work: 'modes' })

export function sessionModesIssuerOf(env: EntryEnv) {
  const { issuer, sessionModesActor } = principalsOf(env)
  return (tenant: TenantId): ActingForTenantPrincipal | undefined => {
    const result = issuer.issueActingForTenant({
      actor: sessionModesActor,
      tenant,
      work: SESSION_MODES_WORK,
    })
    return 'ok' in result ? result.ok : undefined
  }
}

export const TENANT_SCOPE_WORK = Object.freeze({
  owner: 'harness.runtime-context',
  work: 'tenant-scope',
})

/** The principal the tenant-level scope of Runtime Context is held, supplied and read as. */
export function tenantScopeIssuerOf(env: EntryEnv) {
  const { issuer, tenantScopeActor } = principalsOf(env)
  return (tenant: TenantId): ActingForTenantPrincipal | undefined => {
    const result = issuer.issueActingForTenant({
      actor: tenantScopeActor,
      tenant,
      work: TENANT_SCOPE_WORK,
    })
    return 'ok' in result ? result.ok : undefined
  }
}

export function transcriptionIssuerOf(env: EntryEnv) {
  const { issuer, transcriptionActor } = principalsOf(env)
  return (tenant: TenantId): ActingForTenantPrincipal | undefined => {
    const result = issuer.issueActingForTenant({
      actor: transcriptionActor,
      tenant,
      work: { owner: TRANSCRIPTION_WORK_OWNER, work: 'recording' },
    })
    return 'ok' in result ? result.ok : undefined
  }
}

export function searchRewordingIssuerOf(env: EntryEnv) {
  const { issuer, searchRewordingActor } = principalsOf(env)
  return (tenant: TenantId): ActingForTenantPrincipal | undefined => {
    const result = issuer.issueActingForTenant({
      actor: searchRewordingActor,
      tenant,
      work: { owner: SEARCH_REWORDING_WORK_OWNER, work: 'words' },
    })
    return 'ok' in result ? result.ok : undefined
  }
}

export const TOOL_DECISIONS_WORK = Object.freeze({ owner: 'harness.tool-decisions', work: 'ask' })

export function toolDecisionsIssuerOf(env: EntryEnv) {
  const { issuer, toolDecisionsActor } = principalsOf(env)
  return (tenant: TenantId): ActingForTenantPrincipal | undefined => {
    const result = issuer.issueActingForTenant({
      actor: toolDecisionsActor,
      tenant,
      work: TOOL_DECISIONS_WORK,
    })
    return 'ok' in result ? result.ok : undefined
  }
}

/** The system principal dispatch works as: it holds the three purposes of a part of another domain. */
export function dispatchPrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).dispatchActor
}

/** The system principal Jobs work as: it creates the session of a Job and is the owner of the goal it sets there. */
export function schedulePrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).scheduleActor
}

/** The system principal notifications work as: it puts a delivery unit into the session it is for, and nothing else. */
export function notificationPrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).notificationActor
}

/** The system principal DRB's consumers port works as: it lists the sessions of a tenant, and nothing else. */
export function drbPrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).drbActor
}

export function mcpNotificationPrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).mcpNotificationActor
}

export type SessionWorkIssue = (
  input: Readonly<{ tenant: TenantId; session: string }>,
) => Outcome<ActingForTenantPrincipal, IssueFailure>

export function sessionWorkIssuerOf(env: EntryEnv): SessionWorkIssue {
  const { issuer, sessionWorkActor } = principalsOf(env)
  return ({ tenant, session }) =>
    issuer.issueActingForTenant({
      actor: sessionWorkActor,
      tenant,
      work: { owner: SESSION_WORK_OWNER, work: session },
    })
}

export function personCallIssuerOf(
  env: EntryEnv,
): (tenant: TenantId) => ActingForTenantPrincipal | undefined {
  const { issuer, personCallsActor } = principalsOf(env)
  return (tenant: TenantId): ActingForTenantPrincipal | undefined => {
    const account = accountTextOf(tenant)
    if (account === undefined) return undefined
    const result = issuer.issueActingForTenant({
      actor: personCallsActor,
      tenant,
      work: { owner: PERSON_CALLS_OWNER, work: account },
    })
    return 'ok' in result ? result.ok : undefined
  }
}

class EntryPrincipalVerifier extends PrincipalVerifierService {
  readonly verify: PrincipalVerifier['verify']
  constructor(ctx: Context, verifier: PrincipalVerifier) {
    super(ctx)
    this.verify = value => verifier.verify(value)
  }
}

class EntryPrincipalIssuer extends PrincipalIssuerService {
  readonly issueSystem: PrincipalIssuer['issueSystem']
  readonly issueActingForTenant: PrincipalIssuer['issueActingForTenant']
  constructor(ctx: Context, issuer: PrincipalIssuer) {
    super(ctx)
    this.issueSystem = input => issuer.issueSystem(input)
    this.issueActingForTenant = input => issuer.issueActingForTenant(input)
  }
}

class EntrySessionPrincipals extends SessionInternalPrincipalsService<Principal> {
  readonly coordinator: Principal
  readonly maintainer: Principal
  constructor(ctx: Context, principals: Pick<EntryPrincipals, 'coordinator' | 'maintainer'>) {
    super(ctx)
    this.coordinator = principals.coordinator
    this.maintainer = principals.maintainer
  }
}

export const principalVerifier: EntryObjectModule = {
  name: principalVerifierKey,
  implementation: 'real',
  install(scope, env) {
    new EntryPrincipalVerifier(scope, verifierOf(env))
  },
}

export const principalIssuer: EntryObjectModule = {
  name: principalIssuerKey,
  implementation: 'real',
  install(scope, env) {
    new EntryPrincipalIssuer(scope, principalsOf(env).issuer)
  },
}

export const sessionPrincipals: EntryObjectModule = {
  name: sessionPrincipalsKey,
  implementation: 'real',
  install(scope, env) {
    new EntrySessionPrincipals(scope, principalsOf(env))
  },
}

export function modelToolsPrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).modelToolsActor
}

export function toolOutcomesPrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).toolOutcomesActor
}

export function workspacePrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).workspaceActor
}

export function livePrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).liveActor
}

export function browserPrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).browserActor
}

export function computerPrincipalOf(env: EntryEnv): SystemPrincipal {
  return principalsOf(env).computerActor
}
