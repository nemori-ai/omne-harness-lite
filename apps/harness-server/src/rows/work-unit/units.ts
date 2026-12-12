import { Service, type Context } from '@deepseek-ai/cordis'
import type { TenantStand, UnitHold } from '../../unit-gate.ts'
import { heldOutbox, noticedTenants, type HeldOutbox, type HeldOutboxPorts } from './held-outbox.ts'
import { heldTenants } from './held-tenants.ts'
import { TenantViews, type TenantView } from './tenant-views.ts'

export type TenantUnitsPorts = Omit<HeldOutboxPorts, 'drain'> &
  Readonly<{
    tenants(): Promise<readonly string[]>
    stand: TenantStand | undefined
  }>

const HELD: UnitHold = { kind: 'held' }
const UNREAD: UnitHold = {
  kind: 'unavailable',
  diagnostic: 'the views of the tenant could not be read',
}

/** What a row asks about the tenant unit without holding the storage: whose a tenant's work is now, and when a
 *  tenant's domain committed in any process. */
export class TenantUnitsService extends Service {
  static readonly provide = 'tenantUnits'
  private readonly ports: TenantUnitsPorts
  private readonly views = new TenantViews()
  private unfollow: (() => void) | undefined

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

  noticed(run: Parameters<typeof noticedTenants>[1], lost: () => void): () => void {
    return noticedTenants(this.ports, run, lost)
  }

  follow(tenant: TenantView['tenant'], all: TenantView['all']): () => void {
    const leave = this.views.add({ tenant, all })
    this.unfollow ??= this.noticed(
      (ref, at) =>
        void (at === undefined ? this.views.reread(ref) : this.views.caughtUp(ref, at, at)),
      () => void this.views.lost(),
    )
    return () => {
      leave()
      if (this.views.size > 0) return
      this.unfollow?.()
      this.unfollow = undefined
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
    await this.views.reread(tenant)
  }

  /** Whether a call of the tenant that names no session is answered here: by the holder, once its views read what others committed. */
  async standFor(tenant: string, ownerGone: boolean): Promise<UnitHold> {
    if (this.ports.stand === undefined) return HELD
    const answer = await this.ports.stand(tenant, ownerGone)
    if (answer.kind === 'unavailable') return answer
    if (answer.kind === 'held') return { kind: 'elsewhere', owner: answer.owner }
    const { committed, lastByOthers } = answer
    const needed = { generation: committed.generation, seq: lastByOthers }
    return (await this.views.caughtUp(tenant, needed, committed)) ? HELD : UNREAD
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
