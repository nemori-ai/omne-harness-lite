/** Seats of one storage provider: the rules of docs/architecture/verification/slot-seats/SlotSeats.tla. */
export type SeatRules = Readonly<{
  minStayMs: number
  waitMs: number
  yieldRule?: 'mark' | 'idle'
  order?: 'fifo' | 'any'
}>

export type SeatHooks = Readonly<{
  free: () => boolean
  slots: () => number
  took: (domain: string) => void
  busy: (domain: string) => boolean
  usedAt: (domain: string) => number | undefined
  takeBack: (domain: string) => Promise<void>
}>

type Seat = Readonly<{ at: number; cameBack: boolean }>

type Waiter = Readonly<{
  domain: string
  grant: (taken: boolean) => void
  timer: NodeJS.Timeout | undefined
}>

/** How many seats that came back may be taken before their least stay: at most a round of the slots, all there at the start, and a round comes back in each least stay. That is the pace at which seats that stay it are taken anyway; spent ahead, it spares a waiter the wait while seats stand idle. */
class Credit {
  private readonly minStayMs: number
  private readonly most: () => number
  private spent = 0
  private at = 0

  constructor(minStayMs: number, most: () => number) {
    this.minStayMs = minStayMs
    this.most = most
  }

  /** Spends one, or tells when there is one to spend. */
  spend(now: number): true | number {
    const each = this.minStayMs / this.most()
    this.spent = Math.max(0, this.spent - (now - this.at) / each)
    this.at = now
    const over = this.spent + 1 - this.most()
    if (over > 0) return now + over * each
    this.spent += 1
    return true
  }
}

export class SeatTable {
  private readonly rules: SeatRules
  private readonly hooks: SeatHooks
  private readonly seats = new Map<string, Seat>()
  private readonly takenAt = new Map<string, number>()
  private readonly leaving = new Map<string, PromiseWithResolvers<void>>()
  private readonly takingBack = new Set<string>()
  private readonly queue: Waiter[] = []
  private readonly marks = new Map<string, number>()
  private readonly freed = new Set<() => void>()
  private readonly credit: Credit
  private recheck: { due: number; timer: NodeJS.Timeout } | null = null

  constructor(rules: SeatRules, hooks: SeatHooks) {
    this.rules = rules
    this.hooks = hooks
    this.credit = new Credit(rules.minStayMs, hooks.slots)
  }

  isLeaving(domain: string): boolean {
    return this.leaving.has(domain)
  }

  marksOf(domain: string): number {
    return this.marks.get(domain) ?? 0
  }

  unseat(domain: string, now: number): void {
    if (!this.seats.delete(domain)) return
    this.takenAt.delete(domain)
    this.takenAt.set(domain, now)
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
        const index = this.queue.indexOf(waiter)
        if (index >= 0) this.queue.splice(index, 1)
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

  /** Lowering the limit takes back the seat at rest used least lately, however short its stay. */
  shrink(now: number): Promise<void> | null {
    if (this.leaving.size > 0) return null
    const seat = this.coldest(now, 'idle')
    if (seat === null) return null
    this.mark(seat.domain)
    return this.hooks.takeBack(seat.domain)
  }

  close(): void {
    if (this.recheck !== null) clearTimeout(this.recheck.timer)
    this.recheck = null
    for (const waiter of this.queue.splice(0)) {
      clearTimeout(waiter.timer)
      waiter.grant(false)
    }
    for (const resolve of this.freed) resolve()
    this.freed.clear()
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
    for (const [gone, at] of this.takenAt) {
      if (at > now - this.rules.minStayMs) break
      this.takenAt.delete(gone)
    }
    const cameBack = this.takenAt.delete(domain)
    this.hooks.took(domain)
    this.seats.set(domain, { at: now, cameBack })
  }

  private mark(domain: string): void {
    this.leaving.set(domain, Promise.withResolvers<void>())
    this.marks.set(domain, this.marksOf(domain) + 1)
  }

  /** Hands free slots to the queue in order, then to claimants; while anyone waits, marks the coldest seat to leave. */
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
    const loose = this.coldest(now, 'loose')
    const seat = loose ?? this.coldest(now, this.rules.yieldRule === 'idle' ? 'idle' : 'any')
    if (seat === null) return
    if (this.takingBack.has(seat.domain)) return
    const due = seat.at + this.rules.minStayMs
    if (loose === null && due > now) {
      const paid = this.hooks.busy(seat.domain) ? due : this.credit.spend(now)
      if (paid !== true) return this.later(Math.min(due, paid), Math.min(due, paid) - now)
    }
    if (this.rules.yieldRule !== 'idle') this.mark(seat.domain)
    this.takingBack.add(seat.domain)
    void this.hooks.takeBack(seat.domain).finally(() => this.takingBack.delete(seat.domain))
  }

  /** A seat with work under way counts as used now; at a tie, the one seated first. Loose: idle, and not come back. */
  private coldest(
    now: number,
    among: 'any' | 'idle' | 'loose',
  ): { domain: string; at: number } | null {
    let best: { domain: string; at: number; used: number } | null = null
    for (const [domain, { at, cameBack }] of this.seats) {
      const busy = this.hooks.busy(domain)
      if ((busy && among !== 'any') || (cameBack && among === 'loose')) continue
      const used = busy ? now : Math.max(at, this.hooks.usedAt(domain) ?? at)
      if (best === null || used < best.used || (used === best.used && at < best.at))
        best = { domain, at, used }
    }
    return best
  }

  /** The seat used least lately has not stayed its least stay: look again when it has, or sooner. */
  private later(due: number, wait: number): void {
    if (this.recheck !== null && this.recheck.due <= due) return
    if (this.recheck !== null) clearTimeout(this.recheck.timer)
    const timer = setTimeout(() => {
      this.recheck = null
      this.wake(due)
    }, wait)
    timer.unref()
    this.recheck = { due, timer }
  }
}
