export type Fit = 'fits' | 'share' | 'domain' | 'global'

export type Resource<N> = Readonly<{
  fit(need: N): Fit
  take(need: N): () => void
}>

export type Granted = Readonly<{ kind: 'granted'; release(): void }>
export type Acquired =
  | Granted
  | Readonly<{ kind: 'full' }>
  | Readonly<{ kind: 'expired' }>
  | Readonly<{ kind: 'aborted' }>
  | Readonly<{ kind: 'closing' }>

export type WaitLimits = Readonly<{ perDomain: number; global: number }>

/** The share is the party a request is for; '' is the share of the domain itself. */
export type Flow = Readonly<{ domain: string; share: string }>

type Waiter<N> = {
  readonly need: N
  resolve: (acquired: Acquired) => void
  timer: NodeJS.Timeout | undefined
  readonly signal: AbortSignal | undefined
  readonly onAbort: () => void
}

export const keyOf = (flow: Flow): string =>
  `${String(flow.domain.length)}:${flow.domain}${flow.share}`

export class WaitingQueue<N extends Flow> {
  private readonly resource: Resource<N>
  private readonly limits: WaitLimits
  private readonly flows = new Map<string, Waiter<N>[]>()
  private waiting = 0
  private closed = false

  constructor(resource: Resource<N>, limits: WaitLimits) {
    this.resource = resource
    this.limits = limits
  }

  acquire(need: N, waitMs: number, signal?: AbortSignal): Acquired | Promise<Acquired> {
    if (this.closed) return { kind: 'closing' }
    if (signal?.aborted === true) return { kind: 'aborted' }
    if (waitMs === 0) {
      if (this.flows.size === 0 && this.resource.fit(need) === 'fits')
        return { kind: 'granted', release: this.grant(need) }
      if (!this.canAccept(need)) return { kind: 'full' }
      return this.overtake(need) ?? { kind: 'expired' }
    }
    if (!this.hasRoom(need)) return { kind: 'full' }
    let answer: Acquired | null = null
    const waiter: Waiter<N> = {
      need,
      resolve: acquired => void (answer = acquired),
      timer: undefined,
      signal,
      onAbort: () => this.leave(waiter, { kind: 'aborted' }),
    }
    this.join(waiter)
    this.scan()
    if (answer !== null) return answer
    if (waitMs === 0) {
      const expired: Acquired = { kind: 'expired' }
      this.leave(waiter, expired)
      return expired
    }
    return new Promise<Acquired>(resolve => {
      waiter.resolve = resolve
      waiter.timer = setTimeout(() => this.leave(waiter, { kind: 'expired' }), waitMs)
      signal?.addEventListener('abort', waiter.onAbort)
    })
  }

  close(): void {
    this.closed = true
    const waiters = [...this.flows.values()].flat()
    this.flows.clear()
    this.waiting = 0
    for (const waiter of waiters) this.settle(waiter, { kind: 'closing' })
  }

  private waitingIn(domain: string): number {
    let count = 0
    for (const waiters of this.flows.values())
      if (waiters[0]?.need.domain === domain) count += waiters.length
    return count
  }

  private overtake(need: N): Granted | null {
    if (this.flows.has(keyOf(need))) return null
    for (const turn of this.flows) if (this.resource.fit(turn[1][0]!.need) === 'global') return null
    if (this.resource.fit(need) !== 'fits') return null
    return { kind: 'granted', release: this.grant(need) }
  }

  private canAccept(need: N): boolean {
    const domainFull = this.waitingIn(need.domain) >= this.limits.perDomain
    if (!domainFull && this.waiting < this.limits.global) return true
    const longest = this.longestIn(domainFull ? need.domain : null)
    const own = this.flows.get(keyOf(need))?.length ?? 0
    return own + 2 <= longest.length
  }

  /** A full list makes room for a flow that is two waiters shorter than the longest: its newest waiter leaves. */
  private hasRoom(need: N): boolean {
    const domainFull = this.waitingIn(need.domain) >= this.limits.perDomain
    if (!domainFull && this.waiting < this.limits.global) return true
    const longest = this.longestIn(domainFull ? need.domain : null)
    const own = this.flows.get(keyOf(need))?.length ?? 0
    if (own + 2 > longest.length) return false
    this.settle(longest.pop()!, { kind: 'full' })
    this.waiting -= 1
    return true
  }

  private longestIn(domain: string | null): Waiter<N>[] {
    let longest: Waiter<N>[] = []
    for (const waiters of this.flows.values())
      if (
        waiters.length > longest.length &&
        (domain === null || waiters[0]?.need.domain === domain)
      )
        longest = waiters
    return longest
  }

  private join(waiter: Waiter<N>): void {
    const key = keyOf(waiter.need)
    const waiters = this.flows.get(key)
    if (waiters === undefined) this.flows.set(key, [waiter])
    else waiters.push(waiter)
    this.waiting += 1
  }

  /** The flows take turns: the first whose oldest waiter fits is served and goes to the end. */
  private scan(): void {
    for (;;) {
      const turn = this.next()
      if (turn === null) return
      const [key, waiters] = turn
      const waiter = waiters.shift()!
      this.waiting -= 1
      this.flows.delete(key)
      if (waiters.length > 0) this.flows.set(key, waiters)
      this.settle(waiter, { kind: 'granted', release: this.grant(waiter.need) })
    }
  }

  private next(): [string, Waiter<N>[]] | null {
    for (const turn of this.flows) {
      const fit = this.resource.fit(turn[1][0]!.need)
      if (fit === 'fits') return turn
      if (fit === 'global') return null
    }
    return null
  }

  private grant(need: N): () => void {
    const giveBack = this.resource.take(need)
    let done = false
    return () => {
      if (done) return
      done = true
      giveBack()
      this.scan()
    }
  }

  private leave(waiter: Waiter<N>, acquired: Acquired): void {
    const key = keyOf(waiter.need)
    const waiters = this.flows.get(key)
    const index = waiters?.indexOf(waiter) ?? -1
    if (waiters === undefined || index < 0) return
    waiters.splice(index, 1)
    this.waiting -= 1
    if (waiters.length === 0) this.flows.delete(key)
    this.settle(waiter, acquired)
    this.scan()
  }

  private settle(waiter: Waiter<N>, acquired: Acquired): void {
    clearTimeout(waiter.timer)
    waiter.signal?.removeEventListener('abort', waiter.onAbort)
    waiter.resolve(acquired)
  }
}
