import { tenantIdSchema, type Actor, type DrbServices } from '@omne-harness/drb-contract'
import type { ScheduleFeature, ScheduleProgram } from '@omne-harness/schedule-contract'
import type { TenantDomainListing } from '@omne-harness/sql-contract'

export const DRB_IDLE_CHECK = 'drb.idle-check'
const SYSTEM: Actor = { kind: 'system', component: DRB_IDLE_CHECK }

export type IdleCheckReads = Readonly<{
  services: () => DrbServices | undefined
  listing: () => Promise<TenantDomainListing>
}>

/** What kept a tenant from being swept whole, or null when every DRB of it took its step. */
async function missedIn(services: DrbServices, tenant: string): Promise<string | null> {
  const parsed = tenantIdSchema.safeParse(tenant)
  if (!parsed.success) return `${tenant}: no tenant of DRB`
  const asker = { tenant: parsed.data, principal: null }
  const answer = await services.close.idle(asker, SYSTEM).catch(() => undefined)
  if (answer === undefined) return `${tenant}: the check threw`
  if (answer.kind !== 'done') return `${tenant}: ${answer.kind}`
  const { unread } = answer.value
  const left = unread.map(({ drb, reason }) => `${drb} (${reason})`)
  return left.length === 0 ? null : `${tenant}: left as they were ${left.join(', ')}`
}

/** One pass over every tenant. A tenant that cannot be read is skipped till the next pass, and the run fails naming it: it did not sweep everything. */
export function idleCheckProgram(reads: IdleCheckReads): ScheduleProgram {
  return {
    name: DRB_IDLE_CHECK,
    async run() {
      const services = reads.services()
      if (services === undefined) throw new Error('DRB is not there now')
      const listing = await reads.listing()
      if (listing.kind !== 'ready') throw new Error(`the tenants are not listed: ${listing.kind}`)
      const tenants = listing.entries.flatMap(({ tenant, domain }) =>
        domain.scope.kind === 'tenant' ? [tenant] : [],
      )
      const missed: string[] = []
      for (const tenant of tenants) {
        const missing = await missedIn(services, tenant)
        if (missing !== null) missed.push(missing)
      }
      if (missed.length > 0)
        throw new Error(
          `${String(missed.length)} of ${String(tenants.length)} tenants not swept: ${missed.join('; ')}`,
        )
      return { result: true }
    },
  }
}

/** The system feature that runs it: placed for the deployment, not controllable, so no tenant subscribes to it. */
export const DRB_IDLE_FEATURE = {
  name: DRB_IDLE_CHECK,
  version: 1,
  title: 'DRB 闲置检查',
  description:
    '每五分钟看一遍闲置后睡的 DRB：用它的会话都闲满策略写的分钟数，或没有会话用它、最后一条经手（睡与醒不算）过了这么久，就让它睡下；睡着的再被用到时醒来。',
  controllable: false,
  parameters: {},
  staggerWindowMs: 60_000,
  policyVersion: 'drb-idle-1',
  template: () =>
    ({
      recurrence: {
        kind: 'cron',
        expression: '*/5 * * * *',
        begin: '2026-01-01T00:00:00',
        until: null,
      },
      limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
      binding: { kind: 'explicit', timezone: 'UTC', calendar: null },
      calendarOverlay: null,
      purpose: {
        kind: 'execution',
        work: { kind: 'program', programRef: DRB_IDLE_CHECK, input: {} },
        scope: { kind: 'fleet' },
        catchUp: { kind: 'none' },
        overlap: 'skip',
        misfire: null,
      },
    }) as unknown as ReturnType<ScheduleFeature['template']>,
} satisfies ScheduleFeature
