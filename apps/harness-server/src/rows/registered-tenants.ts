import type { TenantDomainListing } from '@omne-harness/sql-contract'

export type RegisteredTenantsPorts = Readonly<{
  listing(): Promise<TenantDomainListing>
  open(tenant: string): void | Promise<void>
  warn(message: string): void
}>

const CONCURRENCY = 4

const textOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'a thrown value that is not an error'

/** The tenants the listing names; none, said once, when the listing cannot be read. */
export async function registeredTenants(
  label: string,
  ports: Pick<RegisteredTenantsPorts, 'listing' | 'warn'>,
): Promise<readonly string[]> {
  let listing: TenantDomainListing
  try {
    listing = await ports.listing()
  } catch {
    ports.warn(`${label}: the tenant domain listing threw; tenants open on first use`)
    return []
  }
  if (listing.kind !== 'ready') {
    ports.warn(
      `${label}: the tenant domain listing answered ${listing.kind}; tenants open on first use`,
    )
    return []
  }
  return listing.entries.flatMap(({ tenant, domain }) =>
    domain.scope.kind === 'tenant' ? [tenant] : [],
  )
}

type OpeningPorts = Pick<RegisteredTenantsPorts, 'open' | 'warn'>

/** Opens what is waiting, one after another; `emptied` runs in the step that found nothing waiting. */
async function drain(
  label: string,
  ports: OpeningPorts,
  waiting: string[],
  emptied: () => void = () => {},
): Promise<void> {
  for (let tenant = waiting.shift(); tenant !== undefined; tenant = waiting.shift()) {
    try {
      await ports.open(tenant)
    } catch (error) {
      ports.warn(
        `${label}: the tenant ${tenant} did not open: ${textOf(error)}; it opens on first use`,
      )
    }
  }
  emptied()
}

export async function openRegisteredTenants(
  label: string,
  ports: RegisteredTenantsPorts,
): Promise<number> {
  const tenants = await registeredTenants(label, ports)
  const waiting = [...tenants]
  const workers = Math.min(CONCURRENCY, tenants.length)
  await Promise.all(Array.from({ length: workers }, () => drain(label, ports, waiting)))
  return tenants.length
}

export type TenantOpeningQueue = Readonly<{ add(tenant: string): void; stop(): void }>

/** A queue that stays: tenants open one at a time in the order they came, a failed one is not
 * opened again, and once stopped it takes none. */
export function tenantOpeningQueue(label: string, ports: OpeningPorts): TenantOpeningQueue {
  const waiting: string[] = []
  let draining = false
  let stopped = false
  return {
    add(tenant) {
      if (stopped) return
      waiting.push(tenant)
      if (draining) return
      draining = true
      void drain(label, ports, waiting, () => (draining = false))
    },
    stop() {
      stopped = true
      waiting.length = 0
    },
  }
}
