import { monotonicClock } from '../../shutdown.ts'

type Wait = Readonly<{ over: Promise<void>; end(): void }>

/** One wait a tenant, shared, for its holder to open it: the limit runs from the first look that found it not open, and
 *  a tenant waited for to the limit is not waited for again until it was open. */
export class HolderWaits {
  private readonly waits = new Map<string, Wait>()
  private readonly overdue = new Set<string>()
  private readonly limitMs: number
  private closed = false

  constructor(limitMs: number) {
    this.limitMs = limitMs
  }

  /** Whether the tenant is waited for from here on. When the limit passes first `lastLook` runs, and the wait ends with it. */
  begin(tenantRef: string, lastLook: () => Promise<unknown>): boolean {
    if (this.limitMs <= 0 || this.overdue.has(tenantRef)) return false
    if (this.closed || this.waits.has(tenantRef)) return true
    const { promise, resolve } = Promise.withResolvers<void>()
    const limit = monotonicClock.after(this.limitMs)
    const end = (): void => {
      limit.cancel()
      this.waits.delete(tenantRef)
      resolve()
    }
    this.waits.set(tenantRef, { over: promise, end })
    void limit.promise.then(() => {
      this.overdue.add(tenantRef)
      void lastLook().then(end, end)
    })
    return true
  }

  of(tenantRef: string): Promise<void> | undefined {
    return this.waits.get(tenantRef)?.over
  }

  /** Nothing is left to wait for: whoever waits looks for itself. */
  end(tenantRef: string): void {
    this.waits.get(tenantRef)?.end()
  }

  opened(tenantRef: string): void {
    this.overdue.delete(tenantRef)
    this.end(tenantRef)
  }

  close(): void {
    this.closed = true
    for (const wait of this.waits.values()) wait.end()
  }
}
