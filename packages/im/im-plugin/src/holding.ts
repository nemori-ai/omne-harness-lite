import type { ImLocalApplication } from '@omne-harness/im-local'

type Holds = Pick<ImLocalApplication, 'holds'>
type Release = () => Promise<void>

/** Which tenants this process holds, kept apart from the application that hears for them: one that comes in the place of another hears for the same tenants. */
export function createHolding() {
  const tenants = new Map<string, Release | null>()
  let application: Holds | null = null
  return {
    /** The process holds the tenant from now on, until what is given back is called. */
    start(tenant: string): Release {
      tenants.set(tenant, application?.holds(tenant) ?? null)
      return async () => {
        const release = tenants.get(tenant)
        tenants.delete(tenant)
        await release?.()
      }
    },
    /** This application hears for them from now on, until what is given back is called. It lets go of its links itself when it closes. */
    serve(mine: Holds): () => void {
      application = mine
      for (const tenant of tenants.keys()) tenants.set(tenant, mine.holds(tenant))
      return () => {
        if (application !== mine) return
        application = null
        for (const tenant of tenants.keys()) tenants.set(tenant, null)
      }
    },
  }
}
export type Holding = ReturnType<typeof createHolding>
