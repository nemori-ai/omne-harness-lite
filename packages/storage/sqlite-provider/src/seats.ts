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

type Seat = { at: number; lease: string | undefined }
type Waiter = {
  readonly domain: string
  readonly grant: (taken: boolean) => void
  timer: NodeJS.Timeout | null
}

export class SeatTable {
  private readonly rules: SeatRules
  private readonly hooks: SeatHooks
  private readonly seats = new Map<string, Seat>()
  private readonly leaving = new Set<string>()
  private readonly queue: Waiter[] = []
  private readonly marks = new Map<string, number>()
  private readonly gone = new Map<string, Set<() => void>>()
  private readonly freed = new Set<() => void>()
  private wanted = false
  private recheck: NodeJS.Timeout | null = null

  constructor(rules: SeatRules, hooks: SeatHooks) {
    this.rules = rules
    this.hooks = hooks
  }

  isSeated(domain: string): boolean {
    return this.seats.has(domain)
  }

  isLeaving(domain: string): boolean {
    return this.leaving.has(domain)
  }

  leaseOf(domain: string): string | undefined {
    return this.seats.get(domain)?.lease
  }

  waiting(): readonly string[] {
    return this.queue.map(waiter => waiter.domain)
  }

  marksOf(domain: string): number {
    return this.marks.get(domain) ?? 0
  }

  seatedAt(domain: string): number | undefined {
    return this.seats.get(domain)?.at
  }

  setLease(domain: string, lease: string): void {
    const seat = this.seats.get(domain)
    if (seat !== undefined) seat.lease = lease
  }

  seat(domain: string, now: number): void {
    this.seats.set(domain, { at: now, lease: undefined })
    this.leaving.delete(domain)
  }

  unseat(domain: string, now: number, lease?: string): void {
    const seat = this.seats.get(domain)
    if (seat === undefined) return
    if (lease !== undefined && seat.lease !== undefined && seat.lease !== lease) return
    this.seats.delete(domain)
    this.leaving.delete(domain)
    for (const wake of this.gone.get(domain) ?? []) wake()
    this.gone.delete(domain)
    this.next(now)
  }

  gave(domain: string): Promise<void> {
    if (!this.leaving.has(domain)) return Promise.resolve()
    return new Promise(resolve => {
      const set = this.gone.get(domain) ?? new Set<() => void>()
      set.add(resolve)
      this.gone.set(domain, set)
    })
  }

  take(domain: string, now: number): boolean | Promise<boolean> {
    if (this.hooks.free()) {
      this.hand(domain, now)
      return true
    }
    return new Promise(resolve => {
      const waiter: Waiter = { domain, timer: null, grant: resolve }
      if (this.rules.waitMs > 0)
        waiter.timer = setTimeout(() => {
          const at = this.queue.indexOf(waiter)
          if (at < 0) return
          this.queue.splice(at, 1)
          waiter.timer = null
          waiter.grant(false)
        }, this.rules.waitMs)
      this.queue.push(waiter)
      this.pressure(now)
    })
  }

  private hand(domain: string, now: number): void {
    this.hooks.took(domain)
    this.seat(domain, now)
  }

  private next(now: number): void {
    while (this.queue.length > 0 && this.hooks.free()) {
      const at = this.rules.order === 'any' ? this.queue.length - 1 : 0
      const waiter = this.queue.splice(at, 1)[0]
      if (waiter === undefined) return
      if (waiter.timer !== null) clearTimeout(waiter.timer)
      waiter.timer = null
      this.hand(waiter.domain, now)
      waiter.grant(true)
    }
    if (this.hooks.free()) this.release()
    else if (this.queue.length > 0 || this.wanted) this.pressure(now)
  }

  private release(): void {
    this.wanted = false
    for (const wake of this.freed) wake()
    this.freed.clear()
  }

  private pressure(now: number): void {
    while (
      (this.queue.length > 0 || this.wanted) &&
      !this.hooks.free() &&
      this.leaving.size === 0
    ) {
      const victim = this.victim(now)
      if (victim === null) return this.later(now)
      if (victim.rule === 'mark') {
        this.leaving.add(victim.domain)
        this.marks.set(victim.domain, this.marksOf(victim.domain) + 1)
      }
      void this.hooks.takeBack(victim.domain)
      return
    }
    if (this.hooks.free()) this.release()
  }

  claim(now: number): Promise<void> | null {
    if (this.hooks.free()) return Promise.resolve()
    if (this.seats.size === 0 && this.leaving.size === 0) return null
    this.wanted = true
    this.pressure(now)
    if (this.hooks.free()) return Promise.resolve()
    return new Promise(resolve => {
      this.freed.add(resolve)
    })
  }

  private victim(now: number): { domain: string; rule: 'mark' | 'idle' } | null {
    const candidates: { domain: string; stay: number }[] = []
    for (const [domain, seat] of this.seats) {
      if (this.leaving.has(domain)) continue
      const stay = now - seat.at
      if (stay < this.rules.minStayMs) continue
      if (this.rules.yieldRule === 'idle' && this.hooks.busy(domain)) continue
      candidates.push({ domain, stay })
    }
    if (candidates.length === 0) return null
    const rank = (candidate: { domain: string; stay: number }): number =>
      candidate.stay * 2 + (this.hooks.atRest(candidate.domain) ? 1 : 0)
    let best = candidates[0]!
    for (const candidate of candidates) if (rank(candidate) > rank(best)) best = candidate
    return { domain: best.domain, rule: this.rules.yieldRule === 'idle' ? 'idle' : 'mark' }
  }

  shrink(now: number): Promise<void> | null {
    if (this.leaving.size > 0) return null
    let best: { domain: string; stay: number } | null = null
    for (const [domain, seat] of this.seats) {
      if (this.hooks.busy(domain)) continue
      const stay = now - seat.at
      if (best === null || stay > best.stay) best = { domain, stay }
    }
    if (best === null) return null
    this.leaving.add(best.domain)
    this.marks.set(best.domain, this.marksOf(best.domain) + 1)
    return this.hooks.takeBack(best.domain)
  }

  private later(now: number): void {
    if (this.recheck !== null || this.rules.minStayMs <= 0) return
    let wait = Infinity
    for (const seat of this.seats.values()) {
      const left = seat.at + this.rules.minStayMs - now
      if (left > 0) wait = Math.min(wait, left)
    }
    if (!Number.isFinite(wait)) return
    this.recheck = setTimeout(() => {
      this.recheck = null
      this.pressure(now + wait)
    }, wait)
    this.recheck.unref()
  }

  wake(now: number): void {
    this.next(now)
    if (this.queue.length > 0 || this.wanted) this.pressure(now)
  }

  state(): Readonly<{
    seated: readonly string[]
    leaving: readonly string[]
    waiting: readonly string[]
  }> {
    return {
      seated: [...this.seats.keys()],
      leaving: [...this.leaving],
      waiting: this.waiting(),
    }
  }
}
