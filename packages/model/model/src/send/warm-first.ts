/** The gate that lets one first request go before the others that share its beginning; its states and events are those of `verification/models/warm-first/WarmFirst.tla`. */
type Waiting = { out: Set<string>; held: string[] }

/** `started` frees all held; `ended` (no response) puts the one held longest in its place once none is out; `over` is the wait limit: one more goes. */
export type WarmFirst = Readonly<{
  arrive(key: string, member: string, now: number): 'go' | 'hold'
  started(key: string, member: string, now: number, keptMs: number | null): readonly string[]
  ended(key: string, member: string): string | null
  over(key: string): string | null
  withdraw(key: string, member: string): void
  holds(key: string): boolean
  size(): number
}>

export function createWarmFirst(): WarmFirst {
  const waiting = new Map<string, Waiting>()
  const warmUntil = new Map<string, number>()
  const forget = (now: number): void => {
    for (const [key, until] of warmUntil) if (until <= now) warmUntil.delete(key)
  }
  const next = (at: Waiting): string | null => {
    const member = at.held.shift() ?? null
    if (member !== null) at.out.add(member)
    return member
  }
  return {
    arrive(key, member, now) {
      forget(now)
      if (warmUntil.has(key)) return 'go'
      const at = waiting.get(key)
      if (at === undefined) {
        waiting.set(key, { out: new Set([member]), held: [] })
        return 'go'
      }
      at.held.push(member)
      return 'hold'
    },
    started(key, member, now, keptMs) {
      forget(now)
      const at = waiting.get(key)
      const kept = keptMs !== null && keptMs > 0
      if (kept) warmUntil.set(key, now + keptMs)
      if (at === undefined || (!at.out.has(member) && !kept)) return []
      waiting.delete(key)
      return at.held
    },
    ended(key, member) {
      const at = waiting.get(key)
      if (at === undefined || !at.out.delete(member) || at.out.size > 0) return null
      const taking = next(at)
      if (taking === null) waiting.delete(key)
      return taking
    },
    over(key) {
      const at = waiting.get(key)
      return at === undefined ? null : next(at)
    },
    withdraw(key, member) {
      const at = waiting.get(key)
      if (at !== undefined) at.held = at.held.filter(each => each !== member)
    },
    holds: key => (waiting.get(key)?.held.length ?? 0) > 0,
    size: () => waiting.size + warmUntil.size,
  }
}

export type WarmFirstReport = Readonly<{ kind: 'gate-failed' }>
export type WarmFirstGateOptions = Readonly<{
  limitMs: number
  now(): number
  sleep(ms: number, signal: AbortSignal): Promise<void>
  report?(event: WarmFirstReport): void
}>
/** `enter` ends when the request may go; it never refuses one: a gate that fails lets the request go. */
export type WarmFirstGate = Readonly<{
  enter(key: string, member: string, signal: AbortSignal): Promise<void>
  started(key: string, member: string, keptMs: number | null): void
  ended(key: string, member: string): void
}>

export function createWarmFirstGate(options: WarmFirstGateOptions): WarmFirstGate {
  const core = createWarmFirst()
  const release = new Map<string, () => void>()
  const turns = new Map<string, AbortController>()
  const id = (key: string, member: string): string => `${key}\n${member}`
  const failed = (): void => {
    try {
      options.report?.({ kind: 'gate-failed' })
    } catch {}
  }
  const pass = (key: string, member: string | null): void => {
    if (member !== null) release.get(id(key, member))?.()
  }
  /** Counts the wait limit of a key anew while anyone is held at it; a timer that fails holds nobody. */
  function turn(key: string): void {
    turns.get(key)?.abort()
    turns.delete(key)
    if (!core.holds(key)) return
    const timer = new AbortController()
    turns.set(key, timer)
    options.sleep(options.limitMs, timer.signal).then(
      () => {
        if (timer.signal.aborted) return
        pass(key, core.over(key))
        turn(key)
      },
      () => {
        if (timer.signal.aborted) return
        failed()
        while (core.holds(key)) pass(key, core.over(key))
        turns.delete(key)
      },
    )
  }
  function held(key: string, member: string, signal: AbortSignal): Promise<void> {
    return new Promise(done => {
      const leave = (): void => {
        release.delete(id(key, member))
        signal.removeEventListener('abort', given)
        done()
      }
      const given = (): void => {
        core.withdraw(key, member)
        if (!core.holds(key)) turn(key)
        leave()
      }
      release.set(id(key, member), leave)
      if (signal.aborted) return given()
      signal.addEventListener('abort', given, { once: true })
      if (!turns.has(key)) turn(key)
    })
  }
  return {
    async enter(key, member, signal) {
      try {
        if (core.arrive(key, member, options.now()) === 'go') return
        await held(key, member, signal)
      } catch {
        failed()
      }
    },
    started(key, member, keptMs) {
      try {
        for (const freed of core.started(key, member, options.now(), keptMs)) pass(key, freed)
        if (!core.holds(key)) turn(key)
      } catch {
        failed()
      }
    },
    ended(key, member) {
      try {
        const taking = core.ended(key, member)
        if (taking === null) return
        pass(key, taking)
        turn(key)
      } catch {
        failed()
      }
    },
  }
}
