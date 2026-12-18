/** Seats of one storage provider: the rules of docs/architecture/verification/slot-seats/SlotSeats.tla. */
export type SeatRules = Readonly<{
  minStayMs: number
  waitMs: number
  yieldRule?: 'mark' | 'idle'
  order?: 'fifo' | 'any'
}>

export type SeatHooks = Readonly<{
  free: () => boolean
  took: (domain: string) => void
  busy: (domain: string) => boolean
  atRest: (domain: string) => boolean
  takeBack: (domain: string) => Promise<void>
}>

type Waiter = Readonly<{
  domain: string
  grant: (taken: boolean) => void
  timer: NodeJS.Timeout | undefined
}>

export class SeatTable {
  private readonly rules: SeatRules
  private readonly hooks: SeatHooks
  private readonly seats = new Map<string, number>()
  private readonly leaving = new Map<string, PromiseWithResolvers<void>>()
  private readonly queue: Waiter[] = []
  private readonly marks = new Map<string, number>()
  private readonly freed = new Set<() => void>()
  private recheck: NodeJS.Timeout | null = null

  constructor(rules: SeatRules, hooks: SeatHooks) {
    this.rules = rules
    this.hooks = hooks
  }

  isLeaving(domain: string): boolean {
    return this.leaving.has(domain)
  }

  marksOf(domain: string): number {
    return this.marks.get(domain) ?? 0
  }

  unseat(domain: string, now: number): void {
    if (!this.seats.delete(domain)) return
    this.leaving.get(domain)?.resolve()
    this.leaving.delete(domain)
    this.wake(now)
  }

  gave(domain: string): Promise<void> {
    return this.leaving.get(domain)?.promise ?? Promise.resolve()
  }

  take(domain: string, now: number): true | Promise<boolean> {
    if (this.queue.length === 0 && this.hooks.free()) {
      this.hand(domain, now)
      return true
    }
    return new Promise(grant => {
      const expire = (): void => {
        this.queue.splice(this.queue.indexOf(waiter), 1)
        grant(false)
      }
      const timer = this.rules.waitMs > 0 ? setTimeout(expire, this.rules.waitMs) : undefined
      const waiter: Waiter = { domain, grant, timer }
      this.queue.push(waiter)
      this.wake(now)
    })
  }

  /** A claimant that is not a seat (a shared domain's writer, a reader) waits behind the queue for a free slot. */
  claim(now: number): Promise<void> | null {
    if (this.queue.length === 0 && this.hooks.free()) return Promise.resolve()
    if (this.seats.size === 0) return null
    return new Promise(resolve => {
      this.freed.add(resolve)
      this.wake(now)
    })
  }

  /** Lowering the limit takes back a seat at rest, however short its stay. */
  shrink(now: number): Promise<void> | null {
    if (this.leaving.size > 0) return null
    let best: { domain: string; stay: number } | null = null
    for (const [domain, at] of this.seats) {
      if (this.hooks.busy(domain)) continue
      if (best === null || now - at > best.stay) best = { domain, stay: now - at }
    }
    if (best === null) return null
    this.mark(best.domain)
    return this.hooks.takeBack(best.domain)
  }

  state(): Readonly<{
    seated: readonly string[]
    leaving: readonly string[]
    waiting: readonly string[]
  }> {
    return {
      seated: [...this.seats.keys()],
      leaving: [...this.leaving.keys()],
      waiting: this.queue.map(waiter => waiter.domain),
    }
  }

  private hand(domain: string, now: number): void {
    this.hooks.took(domain)
    this.seats.set(domain, now)
  }

  private mark(domain: string): void {
    this.leaving.set(domain, Promise.withResolvers<void>())
    this.marks.set(domain, this.marksOf(domain) + 1)
  }

  /** Hands free slots to the queue in order, then to claimants; while anyone waits, marks one seat to leave. */
  wake(now: number): void {
    while (this.queue.length > 0 && this.hooks.free()) {
      const [waiter] = this.queue.splice(this.rules.order === 'any' ? -1 : 0, 1)
      if (waiter === undefined) return
      clearTimeout(waiter.timer)
      this.hand(waiter.domain, now)
      waiter.grant(true)
    }
    if (this.hooks.free()) {
      for (const resolve of this.freed) resolve()
      return this.freed.clear()
    }
    if ((this.queue.length === 0 && this.freed.size === 0) || this.leaving.size > 0) return
    const victim = this.victim(now)
    if (victim === null) return this.later(now)
    if (this.rules.yieldRule !== 'idle') this.mark(victim)
    void this.hooks.takeBack(victim)
  }

  /** The longest stay past the least one; at an equal stay, one whose write set is at rest. */
  private victim(now: number): string | null {
    let best: { domain: string; rank: number } | null = null
    for (const [domain, at] of this.seats) {
      const stay = now - at
      if (stay < this.rules.minStayMs) continue
      if (this.rules.yieldRule === 'idle' && this.hooks.busy(domain)) continue
      const rank = stay * 2 + (this.hooks.atRest(domain) ? 1 : 0)
      if (best === null || rank > best.rank) best = { domain, rank }
    }
    return best?.domain ?? null
  }

  private later(now: number): void {
    if (this.recheck !== null || this.rules.minStayMs <= 0) return
    let wait = Infinity
    for (const at of this.seats.values()) {
      const left = at + this.rules.minStayMs - now
      if (left > 0) wait = Math.min(wait, left)
    }
    if (!Number.isFinite(wait)) return
    this.recheck = setTimeout(() => {
      this.recheck = null
      this.wake(now + wait)
    }, wait)
    this.recheck.unref()
  }
}
