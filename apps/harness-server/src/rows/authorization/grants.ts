import type { MaintenanceGrant, MaintenanceGrantSource } from '@omne-harness/authorization'
import type { SystemPurpose } from './cells.ts'

export const MAINTENANCE_GRANT_REVISION = '15'

export const AGENT_HOST_COMPONENT = 'agent-host'
export const TOOL_RESIDENCY_COMPONENT = 'toolResidencyPrincipal'
export const TENANT_DOMAIN_SCANNER_COMPONENT = 'tenant-domain-scanner'
export const SESSION_MAINTAINER_COMPONENT = 'sessionPrincipals.maintainer'
export const DISPATCH_COMPONENT = 'dispatch'
export const GOAL_COMPONENT = 'goal'
export const SCHEDULE_COMPONENT = 'schedule'
export const NOTIFICATION_COMPONENT = 'notification'
export const DRB_COMPONENT = 'drb'
export const MODEL_TOOLS_COMPONENT = 'model-tools'
export const LIVE_COMPONENT = 'live'
export const BROWSER_COMPONENT = 'browser'
export const COMPUTER_COMPONENT = 'computer'
export const SESSION_CONTINUITY_HANDOFF_COMPONENT = 'session-continuity-handoff'

export type GrantHolder =
  | typeof AGENT_HOST_COMPONENT
  | typeof TOOL_RESIDENCY_COMPONENT
  | typeof TENANT_DOMAIN_SCANNER_COMPONENT
  | typeof SESSION_MAINTAINER_COMPONENT
  | typeof DISPATCH_COMPONENT
  | typeof GOAL_COMPONENT
  | typeof SCHEDULE_COMPONENT
  | typeof NOTIFICATION_COMPONENT
  | typeof DRB_COMPONENT
  | typeof MODEL_TOOLS_COMPONENT
  | typeof LIVE_COMPONENT
  | typeof BROWSER_COMPONENT
  | typeof COMPUTER_COMPONENT
  | typeof SESSION_CONTINUITY_HANDOFF_COMPONENT

export type ReleaseGrant = MaintenanceGrant & Readonly<{ purposes: readonly SystemPurpose[] }>

function record(component: GrantHolder, purposes: readonly SystemPurpose[]): ReleaseGrant {
  return Object.freeze({
    source: 'harness-server/release',
    record: `maintenance-grant/${component}`,
    revision: MAINTENANCE_GRANT_REVISION,
    purposes: Object.freeze([...purposes]),
    revoked: false,
    generation: MAINTENANCE_GRANT_REVISION,
  })
}

export const MAINTENANCE_GRANTS: Readonly<Record<GrantHolder, ReleaseGrant>> = Object.freeze({
  [TENANT_DOMAIN_SCANNER_COMPONENT]: record(TENANT_DOMAIN_SCANNER_COMPONENT, ['enumerate-tenants']),
  [TOOL_RESIDENCY_COMPONENT]: record(TOOL_RESIDENCY_COMPONENT, ['resident-references']),
  [SESSION_MAINTAINER_COMPONENT]: record(SESSION_MAINTAINER_COMPONENT, ['pending-sessions']),
  [DISPATCH_COMPONENT]: record(DISPATCH_COMPONENT, [
    'session-create',
    'session-input',
    'input-fate',
  ]),
  [GOAL_COMPONENT]: record(GOAL_COMPONENT, ['session-create', 'session-input']),
  [SCHEDULE_COMPONENT]: record(SCHEDULE_COMPONENT, ['session-create']),
  [NOTIFICATION_COMPONENT]: record(NOTIFICATION_COMPONENT, ['session-input']),
  [DRB_COMPONENT]: record(DRB_COMPONENT, ['session-directory', 'session-input', 'input-fate']),
  [MODEL_TOOLS_COMPONENT]: record(MODEL_TOOLS_COMPONENT, ['session-input']),
  [LIVE_COMPONENT]: record(LIVE_COMPONENT, ['session-input']),
  [BROWSER_COMPONENT]: record(BROWSER_COMPONENT, ['session-input', 'session-interrupt']),
  [COMPUTER_COMPONENT]: record(COMPUTER_COMPONENT, ['session-input', 'session-interrupt']),
  [SESSION_CONTINUITY_HANDOFF_COMPONENT]: record(SESSION_CONTINUITY_HANDOFF_COMPONENT, [
    'session-create',
    'session-input',
  ]),
  [AGENT_HOST_COMPONENT]: record(AGENT_HOST_COMPONENT, [
    'agent-instance-publish',
    'agent-instance-quiesce',
    'agent-instance-withdraw',
  ]),
})

function isGrantHolder(
  table: Readonly<Record<GrantHolder, ReleaseGrant>>,
  component: string,
): component is GrantHolder {
  return Object.hasOwn(table, component)
}

/** The holders whose grant a row installs: the grant is revoked while that row is not installed. */
export const ROW_INSTALLED_GRANTS: ReadonlySet<GrantHolder> = new Set([
  DISPATCH_COMPONENT,
  GOAL_COMPONENT,
  SCHEDULE_COMPONENT,
  NOTIFICATION_COMPONENT,
  DRB_COMPONENT,
  MODEL_TOOLS_COMPONENT,
  LIVE_COMPONENT,
  BROWSER_COMPONENT,
  COMPUTER_COMPONENT,
  SESSION_CONTINUITY_HANDOFF_COMPONENT,
])

export function releaseMaintenanceGrants(
  table: Readonly<Record<GrantHolder, ReleaseGrant>> = MAINTENANCE_GRANTS,
  installed: (holder: GrantHolder) => boolean = () => true,
): MaintenanceGrantSource {
  const grantOf = (holder: GrantHolder): ReleaseGrant =>
    ROW_INSTALLED_GRANTS.has(holder) && !installed(holder)
      ? Object.freeze({ ...table[holder], revoked: true })
      : table[holder]
  const source: MaintenanceGrantSource = {
    read: input => {
      const { component } = input.principal
      return Promise.resolve(
        isGrantHolder(table, component)
          ? Object.freeze({ kind: 'found', grant: grantOf(component) })
          : Object.freeze({ kind: 'none' }),
      )
    },
  }
  return Object.freeze(source)
}
