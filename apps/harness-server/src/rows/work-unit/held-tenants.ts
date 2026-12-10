import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { textOf, type TenantJob } from './tenant-jobs.ts'

type Jobs = Readonly<{ contribute(job: TenantJob): () => void }>

export const markOf = (tenant: TenantId | string): string | undefined => {
  if (typeof tenant !== 'string') return textOf(tenant)
  const parsed = tenantCodec.parse(tenant)
  return parsed.ok ? textOf(parsed.value) : undefined
}

/** The tenants whose background work a row does: those its tenant job runs for now. The row gives `owns` to
 *  its application, and is told of each tenant that became its own so that what waited there moves on. */
export function heldTenants(
  jobs: Jobs,
  key: string,
  gained: (tenant: TenantId) => void,
): Readonly<{
  owns(tenant: TenantId | string): Promise<boolean>
  tenants(): readonly string[]
  withdraw(): void
}> {
  const mine = new Set<string>()
  const withdraw = jobs.contribute({
    key,
    start: tenant => {
      const mark = textOf(tenant)
      mine.add(mark)
      try {
        gained(tenant)
      } catch {
        // The row is told again by its own scan: the tenant is held either way.
      }
      return () => void mine.delete(mark)
    },
  })
  return {
    owns: tenant => {
      const mark = markOf(tenant)
      return Promise.resolve(mark !== undefined && mine.has(mark))
    },
    tenants: () => [...mine],
    withdraw,
  }
}
