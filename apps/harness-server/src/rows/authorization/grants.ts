import type { MaintenanceGrant, MaintenanceGrantSource } from '@omne-harness/authorization'
import { officialGrants } from '../../official-declared.ts'
import type { SystemPurpose } from './cells.ts'

export const MAINTENANCE_GRANT_REVISION = '15'

export const AGENT_HOST_COMPONENT = 'agent-host'
export const TOOL_RESIDENCY_COMPONENT = 'toolResidencyPrincipal'
export const TENANT_DOMAIN_SCANNER_COMPONENT = 'tenant-domain-scanner'
export const SESSION_MAINTAINER_COMPONENT = 'sessionPrincipals.maintainer'
export const DISPATCH_COMPONENT = 'dispatch'
export const SCHEDULE_COMPONENT = 'schedule'
export const NOTIFICATION_COMPONENT = 'notification'
export const DRB_COMPONENT = 'drb'
export const MODEL_TOOLS_COMPONENT = 'model-tools'
export const WORKSPACE_COMPONENT = 'workspace'
export const LIVE_COMPONENT = 'live'
export const BROWSER_COMPONENT = 'browser'
export const COMPUTER_COMPONENT = 'computer'
export const SESSION_CONTINUITY_HANDOFF_COMPONENT = 'session-continuity-handoff'

type OwnHolder =
  | typeof AGENT_HOST_COMPONENT
  | typeof TOOL_RESIDENCY_COMPONENT
  | typeof TENANT_DOMAIN_SCANNER_COMPONENT
  | typeof SESSION_MAINTAINER_COMPONENT
  | typeof DISPATCH_COMPONENT
  | typeof SCHEDULE_COMPONENT
  | typeof NOTIFICATION_COMPONENT
  | typeof DRB_COMPONENT
  | typeof MODEL_TOOLS_COMPONENT
  | typeof WORKSPACE_COMPONENT
  | typeof LIVE_COMPONENT
  | typeof BROWSER_COMPONENT
  | typeof COMPUTER_COMPONENT
  | typeof SESSION_CONTINUITY_HANDOFF_COMPONENT

/** A holder of this release, or a component an official Plugin acts as. */
export type GrantHolder = string

export type ReleaseGrant = MaintenanceGrant & Readonly<{ purposes: readonly SystemPurpose[] }>

function record(component: string, purposes: readonly SystemPurpose[]): ReleaseGrant {
  return Object.freeze({
    source: 'harness-server/release',
    record: `maintenance-grant/${component}`,
    revision: MAINTENANCE_GRANT_REVISION,
    purposes: Object.freeze([...purposes]),
    revoked: false,
    generation: MAINTENANCE_GRANT_REVISION,
  })
}

type OwnGrants = Readonly<Record<OwnHolder, ReleaseGrant>>
const OWN_GRANTS: OwnGrants = Object.freeze({
  [TENANT_DOMAIN_SCANNER_COMPONENT]: record(TENANT_DOMAIN_SCANNER_COMPONENT, ['enumerate-tenants']),
  [TOOL_RESIDENCY_COMPONENT]: record(TOOL_RESIDENCY_COMPONENT, ['resident-references']),
  [SESSION_MAINTAINER_COMPONENT]: record(SESSION_MAINTAINER_COMPONENT, ['pending-sessions']),
  [DISPATCH_COMPONENT]: record(DISPATCH_COMPONENT, [
    'session-create',
    'session-input',
    'input-fate',
  ]),
  [SCHEDULE_COMPONENT]: record(SCHEDULE_COMPONENT, ['session-create']),
  [NOTIFICATION_COMPONENT]: record(NOTIFICATION_COMPONENT, ['session-input']),
  [DRB_COMPONENT]: record(DRB_COMPONENT, ['session-directory', 'session-input', 'input-fate']),
  [MODEL_TOOLS_COMPONENT]: record(MODEL_TOOLS_COMPONENT, ['session-input']),
  [WORKSPACE_COMPONENT]: record(WORKSPACE_COMPONENT, ['session-input']),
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

const official = officialGrants()
for (const component of Object.keys(official))
  if (Object.hasOwn(OWN_GRANTS, component))
    throw new Error(`an official plugin acts as ${component}, a component of the release`)

export const MAINTENANCE_GRANTS: OwnGrants & Readonly<Record<GrantHolder, ReleaseGrant>> =
  Object.freeze({
    ...Object.fromEntries(
      Object.entries(official).map(([component, purposes]) => [
        component,
        record(component, purposes),
      ]),
    ),
    ...OWN_GRANTS,
  })

/** The holders whose grant a row installs: the grant is revoked while that row is not installed. */
export const ROW_INSTALLED_GRANTS: ReadonlySet<GrantHolder> = new Set<GrantHolder>([
  DISPATCH_COMPONENT,
  ...Object.keys(official),
  SCHEDULE_COMPONENT,
  NOTIFICATION_COMPONENT,
  DRB_COMPONENT,
  MODEL_TOOLS_COMPONENT,
  WORKSPACE_COMPONENT,
  LIVE_COMPONENT,
  BROWSER_COMPONENT,
  COMPUTER_COMPONENT,
  SESSION_CONTINUITY_HANDOFF_COMPONENT,
])

export function releaseMaintenanceGrants(
  table: Readonly<Record<GrantHolder, ReleaseGrant>> = MAINTENANCE_GRANTS,
  installed: (holder: GrantHolder) => boolean = () => true,
): MaintenanceGrantSource {
  const inForce = (holder: GrantHolder, grant: ReleaseGrant): ReleaseGrant =>
    ROW_INSTALLED_GRANTS.has(holder) && !installed(holder)
      ? Object.freeze({ ...grant, revoked: true })
      : grant
  const source: MaintenanceGrantSource = {
    read: input => {
      const { component } = input.principal
      const grant = Object.hasOwn(table, component) ? table[component] : undefined
      return Promise.resolve(
        grant === undefined
          ? Object.freeze({ kind: 'none' })
          : Object.freeze({ kind: 'found', grant: inForce(component, grant) }),
      )
    },
  }
  return Object.freeze(source)
}
