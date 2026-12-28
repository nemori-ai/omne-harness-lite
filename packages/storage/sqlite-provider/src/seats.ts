import { Credit } from './seat-credit.ts'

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

/** How often a domain comes back, each time within the least stay, before its seat keeps the least stay: a sweep that goes over every domain twice, as a restart does, keeps none. */
const COMES_BACK = 2

/** `back`: how often in a row the domain came back within the least stay of being taken back. */
type Seat = Readonly<{ at: number; back: number }>

type Waiter = Readonly<{
  domain: string
  grant: (taken: boolean) => void
  timer: NodeJS.Timeout | undefined
}>

export class SeatTable {
  private readonly rules: SeatRules
  private readonly hooks: SeatHooks
  private readonly seats = new Map<string, Seat>()
  private readonly taken = new Map<string, Seat>()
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
    const seat = this.seats.get(domain)
    if (seat === undefined) return
    this.seats.delete(domain)
    this.taken.delete(domain)
    this.taken.set(domain, { at: now, back: seat.back })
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
    for (const [gone, { at }] of this.taken) {
      if (at > now - this.rules.minStayMs) break
      this.taken.delete(gone)
    }
    const before = this.taken.get(domain)
    this.taken.delete(domain)
    this.hooks.took(domain)
    this.seats.set(domain, { at: now, back: before === undefined ? 0 : before.back + 1 })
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

  /** A seat with work under way counts as used now; at a tie, the one seated first. Loose: idle, and not one that keeps coming back. */
  private coldest(
    now: number,
    among: 'any' | 'idle' | 'loose',
  ): { domain: string; at: number } | null {
    let best: { domain: string; at: number; used: number } | null = null
    for (const [domain, { at, back }] of this.seats) {
      const busy = this.hooks.busy(domain)
      if ((busy && among !== 'any') || (back >= COMES_BACK && among === 'loose')) continue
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
