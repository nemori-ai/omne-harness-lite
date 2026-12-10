import { Service, type Context } from '@deepseek-ai/cordis'
import { heldOutbox, noticedTenants, type HeldOutbox, type HeldOutboxPorts } from './held-outbox.ts'
import { heldTenants } from './held-tenants.ts'

export type TenantUnitsPorts = Omit<HeldOutboxPorts, 'drain'>

/** What a row asks about the tenant unit without holding the storage: whose a tenant's work is now, and when a
 *  tenant's domain committed in any process. */
export class TenantUnitsService extends Service {
  static readonly provide = 'tenantUnits'
  private readonly ports: TenantUnitsPorts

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
}

export const tenantUnitsKey = TenantUnitsService.provide

export type TenantUnits = Pick<TenantUnitsService, 'owns' | 'held' | 'outbox' | 'noticed'>

const nowhere = async (): Promise<boolean> => false

/** With no generation of the row serving, no tenant's work is this process's and nothing is told. */
export const tenantUnitsUnavailable: TenantUnits = Object.freeze({
  owns: nowhere,
  held: () => ({ owns: nowhere, tenants: () => [], withdraw: () => undefined }),
  outbox: () => ({ owns: nowhere, committed: async () => undefined, withdraw: () => undefined }),
  noticed: () => () => undefined,
})
