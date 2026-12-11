import { Service, type Context } from '@deepseek-ai/cordis'
import { heldOutbox, noticedTenants, type HeldOutbox, type HeldOutboxPorts } from './held-outbox.ts'
import { heldTenants } from './held-tenants.ts'

export type TenantUnitsPorts = Omit<HeldOutboxPorts, 'drain'> &
  Readonly<{
    tenants(): Promise<readonly string[]>
  }>

type View = Readonly<{ tenant(tenant: string): Promise<unknown>; all(): Promise<unknown> }>

/** What a row asks about the tenant unit without holding the storage: whose a tenant's work is now, and when a
 *  tenant's domain committed in any process. */
export class TenantUnitsService extends Service {
  static readonly provide = 'tenantUnits'
  private readonly ports: TenantUnitsPorts
  private readonly views = new Set<View>()

  constructor(ctx: Context, ports: TenantUnitsPorts) {
    super(ctx, TenantUnitsService.provide)
    this.ports = ports
  }

  /** Whether the tenant's work is this process's, asked of the tenant unit at this moment. */
  owns(tenant: string): Promise<boolean> {
    return this.ports.unit(tenant).catch(() => false)
  }

  /** A tenant job of the row: the tenants it runs for, and each one told as this process comes to hold it. */
  held(key: string, gained: Parameters<typeof heldTenants>[2]): ReturnType<typeof heldTenants> {
    return heldTenants(this.ports.jobs, key, gained)
  }

  outbox(key: string, drain: (tenant: string) => unknown): HeldOutbox {
    return heldOutbox(key, { ...this.ports, drain })
  }

  noticed(run: (tenant: string) => void, lost: () => void): () => void {
    return noticedTenants(this.ports, run, lost)
  }

  follow(tenant: View['tenant'], all: View['all']): () => void {
    const view: View = { tenant, all }
    this.views.add(view)
    const quiet = (done: Promise<unknown>): void => void done.catch(() => undefined)
    const unnoticed = this.noticed(
      ref => quiet(tenant(ref)),
      () => quiet(all()),
    )
    return () => {
      this.views.delete(view)
      unnoticed()
    }
  }

  elsewhere(told: (tenant: string) => void): () => void {
    const each = async (): Promise<void> => {
      for (const tenant of await this.ports.tenants()) told(tenant)
    }
    return this.noticed(told, () => void each().catch(() => undefined))
  }

  async caughtUp(tenant: string): Promise<void> {
    if (this.ports.notices === undefined) return
    await Promise.all([...this.views].map(view => view.tenant(tenant).catch(() => undefined)))
  }
}

export const tenantUnitsKey = TenantUnitsService.provide

export type TenantUnits = Pick<
  TenantUnitsService,
  'owns' | 'held' | 'outbox' | 'noticed' | 'follow' | 'caughtUp' | 'elsewhere'
>

const nowhere = async (): Promise<boolean> => false

/** With no generation of the row serving, no tenant's work is this process's and nothing is told. */
export const tenantUnitsUnavailable: TenantUnits = Object.freeze({
  owns: nowhere,
  held: () => ({ owns: nowhere, tenants: () => [], withdraw: () => undefined }),
  outbox: () => ({ owns: nowhere, committed: async () => undefined, withdraw: () => undefined }),
  noticed: () => () => undefined,
  follow: () => () => undefined,
  elsewhere: () => () => undefined,
  caughtUp: async () => undefined,
})
