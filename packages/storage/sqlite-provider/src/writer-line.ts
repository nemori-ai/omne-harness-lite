export type LineHooks = Readonly<{
  takeIfFree: (domain: string) => boolean
  yieldAtRest: (domain: string) => Promise<unknown> | null
  claimSeat: () => Promise<void> | null
  longestAtWork: () => Readonly<{ domain: string; since: number }> | null
  leaveOnceQuiet: (domain: string) => void
  now: () => number
}>

type Waiter = Readonly<{
  domain: string
  grant: (taken: boolean) => void
  timer: NodeJS.Timeout
}>

/** The domains of several owners that want a writer while no slot is free: the rules of
 *  docs/architecture/verification/writer-line/WriterLine.tla. A wait ends at its limit whatever the slots do. */
export class WriterLine {
  readonly #hooks: LineHooks
  readonly #waitMs: number
  readonly #minStayMs: number
  readonly #waiting: Waiter[] = []
  /** How many slots are being given up for those that wait: never more than wait. */
  #making = 0
  #claimed = false
  #leaving: Readonly<{ domain: string; gone: PromiseWithResolvers<void> }> | null = null
  #recheck: NodeJS.Timeout | undefined

  constructor(hooks: LineHooks, waits: Readonly<{ waitMs: number; minStayMs: number }>) {
    this.#hooks = hooks
    this.#waitMs = waits.waitMs
    this.#minStayMs = waits.minStayMs
  }

  take(domain: string): true | Promise<boolean> {
    if (this.#waiting.length === 0 && this.#hooks.takeIfFree(domain)) return true
    return new Promise(grant => {
      const timer = setTimeout(() => {
        this.#waiting.splice(this.#waiting.indexOf(waiter), 1)
        grant(false)
      }, this.#waitMs)
      const waiter: Waiter = { domain, grant, timer }
      this.#waiting.push(waiter)
      this.wake()
    })
  }

  isLeaving(domain: string): boolean {
    return this.#leaving?.domain === domain
  }

  gave(domain: string): Promise<void> {
    return this.#leaving?.domain === domain ? this.#leaving.gone.promise : Promise.resolve()
  }

  left(domain: string): void {
    if (this.#leaving?.domain !== domain) return
    this.#leaving.gone.resolve()
    this.#leaving = null
  }

  /** Told at once whenever a slot comes free or something comes to rest, so none is free while a domain waits. */
  wake(): void {
    let [head] = this.#waiting
    while (head !== undefined && this.#hooks.takeIfFree(head.domain)) {
      this.#waiting.shift()
      clearTimeout(head.timer)
      head.grant(true)
      head = this.#waiting[0]
    }
    while (head !== undefined && this.#making < this.#waiting.length) {
      const made = this.#hooks.yieldAtRest(head.domain)
      if (made === null) return this.#press()
      this.#making += 1
      const done = (): void => {
        this.#making -= 1
        this.wake()
      }
      void made.then(done, done)
    }
  }

  close(): void {
    clearTimeout(this.#recheck)
    for (const { timer, grant } of this.#waiting.splice(0)) {
      clearTimeout(timer)
      grant(false)
    }
  }

  /** Nothing rests: one writer at work starts nothing new, the one that stayed longest, once it stayed its least stay. */
  #press(): void {
    if (this.#leaving !== null || this.#claimed) return
    const claimed = this.#hooks.claimSeat()
    if (claimed !== null) {
      this.#claimed = true
      void claimed.then(() => {
        this.#claimed = false
        this.wake()
      })
      return
    }
    const longest = this.#hooks.longestAtWork()
    if (longest === null) return
    clearTimeout(this.#recheck)
    const left = longest.since + this.#minStayMs - this.#hooks.now()
    if (left > 0) {
      this.#recheck = setTimeout(() => this.wake(), left)
      return void this.#recheck.unref()
    }
    this.#leaving = { domain: longest.domain, gone: Promise.withResolvers() }
    this.#hooks.leaveOnceQuiet(longest.domain)
  }
}
