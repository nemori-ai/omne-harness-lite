/** The gate that lets one first request go before the others that share its beginning; its states and events are those of `verification/models/warm-first/WarmFirst.tla`. */
type Held = Readonly<{ member: string; since: number }>
type Waiting = { leader: string | null; held: Held[] }

/** `started` frees those held; `ended` (no response) puts the one held longest first; `due` frees one that waited the limit. */
export type WarmFirst = Readonly<{
  arrive(key: string, member: string, now: number): 'go' | 'hold'
  started(key: string, member: string, now: number, keptMs: number | null): readonly string[]
  ended(key: string, member: string): string | null
  due(key: string, member: string, now: number): boolean
  withdraw(key: string, member: string): void
  size(): number
}>

export function createWarmFirst(limitMs: number): WarmFirst {
  const waiting = new Map<string, Waiting>()
  const warmUntil = new Map<string, number>()
  const settle = (key: string, at: Waiting): void => {
    if (at.leader === null && at.held.length === 0) waiting.delete(key)
  }
  const forget = (now: number): void => {
    for (const [key, until] of warmUntil) if (until <= now) warmUntil.delete(key)
  }
  return {
    arrive(key, member, now) {
      forget(now)
      if (warmUntil.has(key)) return 'go'
      const at = waiting.get(key)
      if (at === undefined || at.leader === null) {
        waiting.set(key, { leader: member, held: at?.held ?? [] })
        return 'go'
      }
      at.held.push({ member, since: now })
      return 'hold'
    },
    started(key, member, now, keptMs) {
      forget(now)
      const at = waiting.get(key)
      if (keptMs !== null && keptMs > 0) warmUntil.set(key, now + keptMs)
      if (at === undefined || (at.leader !== member && (keptMs === null || keptMs <= 0))) return []
      const freed = at.held.map(each => each.member)
      waiting.delete(key)
      return freed
    },
    ended(key, member) {
      const at = waiting.get(key)
      if (at === undefined || at.leader !== member) return null
      const next = at.held.shift()
      at.leader = next?.member ?? null
      settle(key, at)
      return at.leader
    },
    due(key, member, now) {
      const at = waiting.get(key)
      const held = at?.held.find(each => each.member === member)
      if (at === undefined || held === undefined || now < held.since + limitMs) return false
      at.held = at.held.filter(each => each !== held)
      settle(key, at)
      return true
    },
    withdraw(key, member) {
      const at = waiting.get(key)
      if (at === undefined) return
      at.held = at.held.filter(each => each.member !== member)
      settle(key, at)
    },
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
  const core = createWarmFirst(options.limitMs)
  const release = new Map<string, () => void>()
  const id = (key: string, member: string): string => `${key}\n${member}`
  const failed = (): void => {
    try {
      options.report?.({ kind: 'gate-failed' })
    } catch {}
  }
  function held(key: string, member: string, signal: AbortSignal): Promise<void> {
    return new Promise(pass => {
      const timer = new AbortController()
      const leave = (): void => {
        release.delete(id(key, member))
        timer.abort()
        signal.removeEventListener('abort', given)
        pass()
      }
      const given = (): void => {
        core.withdraw(key, member)
        leave()
      }
      const out = (broken: boolean): void => {
        if (!release.has(id(key, member))) return
        if (broken) failed()
        // The limit has passed by the timer: it goes, whatever the clock of the gate says.
        if (!core.due(key, member, options.now())) core.withdraw(key, member)
        leave()
      }
      release.set(id(key, member), leave)
      if (signal.aborted) return given()
      signal.addEventListener('abort', given, { once: true })
      options.sleep(options.limitMs, timer.signal).then(
        () => out(false),
        () => out(!timer.signal.aborted),
      )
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
        for (const freed of core.started(key, member, options.now(), keptMs))
          release.get(id(key, freed))?.()
      } catch {
        failed()
      }
    },
    ended(key, member) {
      try {
        const next = core.ended(key, member)
        if (next !== null) release.get(id(key, next))?.()
      } catch {
        failed()
      }
    },
  }
}
