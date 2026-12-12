import type { CommitPosition } from '@omne-harness/sql-contract'

export type TenantView = Readonly<{
  tenant(tenant: string): Promise<unknown>
  all(): Promise<unknown>
}>

/** What this process keeps of each tenant, and how far it has read the tenant's commits: a tenant is reread by one
 *  reread at a time, and the position noted is one known before that reread began. */
export class TenantViews {
  private readonly views = new Set<TenantView>()
  private readonly read = new Map<string, CommitPosition>()
  private readonly rereads = new Map<string, Promise<boolean>>()
  private whole: Promise<unknown> = Promise.resolve()

  get size(): number {
    return this.views.size
  }

  add(view: TenantView): () => void {
    this.views.add(view)
    return () => void this.views.delete(view)
  }

  private readTo(tenant: string, needed: CommitPosition): boolean {
    const read = this.read.get(tenant)
    return read !== undefined && read.generation === needed.generation && read.seq >= needed.seq
  }

  private after(tenant: string, step: () => Promise<boolean>): Promise<boolean> {
    const queued = Promise.all([this.rereads.get(tenant), this.whole])
      .then(step)
      .catch(() => false)
    this.rereads.set(tenant, queued)
    void queued.then(() => {
      if (this.rereads.get(tenant) === queued) this.rereads.delete(tenant)
    })
    return queued
  }

  private async rereadIn(tenant: string): Promise<boolean> {
    const reads = [...this.views].map(async view => view.tenant(tenant))
    return (await Promise.allSettled(reads)).every(read => read.status === 'fulfilled')
  }

  /** Rereads the tenant in every view; false when a view could not read. */
  reread(tenant: string): Promise<boolean> {
    return this.after(tenant, () => this.rereadIn(tenant))
  }

  /** Has the views read the tenant up to `needed`, rereading only when they have not; what they then read reaches `reached`. */
  caughtUp(tenant: string, needed: CommitPosition, reached: CommitPosition): Promise<boolean> {
    if (this.readTo(tenant, needed)) return Promise.resolve(true)
    return this.after(tenant, async () => {
      if (this.readTo(tenant, needed)) return true
      if (!(await this.rereadIn(tenant))) return false
      if (!this.readTo(tenant, reached)) this.read.set(tenant, reached)
      return true
    })
  }

  /** Notices were missed for a while: every view rereads all it keeps, and no position is known any more. */
  lost(): Promise<unknown> {
    this.read.clear()
    this.whole = Promise.all([this.whole, ...this.rereads.values()]).then(() =>
      Promise.allSettled([...this.views].map(async view => view.all())),
    )
    return this.whole
  }
}
