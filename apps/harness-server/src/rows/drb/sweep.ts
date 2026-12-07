import { tenantIdSchema, type Asker, type DrbServices } from '@omne-harness/drb-contract'
import type { ScheduleFeature, ScheduleProgram } from '@omne-harness/schedule-contract'
import type { TenantDomainListing } from '@omne-harness/sql-contract'

export type SweepReads = Readonly<{
  services: () => DrbServices | undefined
  listing: () => Promise<TenantDomainListing>
}>

/** One tenant's pass: null when it was swept whole, else what was left and why. */
export type TenantPass = (services: DrbServices, asker: Asker) => Promise<string | null>

/** One pass over every tenant. A tenant that cannot be read is skipped till the next pass, and the run fails naming it: it did not sweep everything. */
export function tenantSweep(name: string, reads: SweepReads, pass: TenantPass): ScheduleProgram {
  return {
    name,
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
        const parsed = tenantIdSchema.safeParse(tenant)
        const asker = parsed.success ? { tenant: parsed.data, principal: null } : null
        const left =
          asker === null
            ? 'no tenant of DRB'
            : await pass(services, asker).catch(() => 'the pass threw')
        if (left !== null) missed.push(`${tenant}: ${left}`)
      }
      if (missed.length > 0)
        throw new Error(
          `${String(missed.length)} of ${String(tenants.length)} tenants not swept: ${missed.join('; ')}`,
        )
      return { result: true }
    },
  }
}

type Sweeping = Readonly<{ name: string; title: string; description: string; policy: string }>

/** A system feature that runs the program of its name every five minutes: placed for the deployment, not controllable, so no tenant subscribes to it. */
export function sweepFeature({ name, title, description, policy }: Sweeping): ScheduleFeature {
  return {
    name,
    version: 1,
    title,
    description,
    controllable: false,
    parameters: {},
    staggerWindowMs: 60_000,
    policyVersion: policy,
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
          work: { kind: 'program', programRef: name, input: {} },
          scope: { kind: 'fleet' },
          catchUp: { kind: 'none' },
          overlap: 'skip',
          misfire: null,
        },
      }) as unknown as ReturnType<ScheduleFeature['template']>,
  }
}
