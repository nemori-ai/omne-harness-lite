import type { Context } from '@deepseek-ai/cordis'
import { createCalendarEnvironmentReader } from '@omne-harness/calendar-adapters'
import { calendarCallContextSchema } from '@omne-harness/calendar-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { TenantId } from '@omne-harness/notification-contract'
import { runtimeContextTenantScopeKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { tenantScopePrincipalsKey } from '../../entry/tenant-scope-principals.ts'

const WHO = 'harness-server.notification.zone'

/** The time zone of a tenant's environment, read from the tenant-level scope. A tenant that set none counts in UTC; null: it cannot be read now. */
export function zoneOf(ctx: Context) {
  const reader = createCalendarEnvironmentReader<unknown>({
    scope: () => ctx.get(runtimeContextTenantScopeKey, false),
    async reader(tenantId) {
      const tenant = tenantCodec.parse(tenantId)
      if (!tenant.ok) return null
      const principal = ctx.get(tenantScopePrincipalsKey, false)?.forTenant(tenant.value)
      return principal === undefined ? null : { principal, tenant: tenant.value }
    },
  })
  return async (tenant: TenantId): Promise<string | null> => {
    const read = await reader.read(
      calendarCallContextSchema.parse({
        principalRef: WHO,
        owner: { kind: 'tenant', tenantId: tenant, ownerId: tenant },
        actor: { kind: 'system', actorRef: WHO },
        authContextRef: WHO,
        requestId: `${WHO}/${crypto.randomUUID()}`,
        originatingSessionRef: null,
      }),
    )
    if (read.kind === 'found') return read.value.timezone
    return read.kind === 'missing' ? 'UTC' : null
  }
}
