import type { DesktopAccount } from './account.ts'
import { Acting } from './acting.ts'
import type { DesktopGuard } from './guard.ts'
import type { DesktopHands } from './hands.ts'
import { Holds } from './holds.ts'
import type { ActingPolicy } from './run.ts'
import { WaysOff } from './seat.ts'
import { StopLocks, type TellStopped } from './stop.ts'
import type { Timers } from './timers.ts'

const REST_LOOK_MS = 60_000

export type KeeperPolicy = ActingPolicy &
  Readonly<{
    restMs: number
    releaseMs: number
  }>
type Parts = Readonly<{
  hands: DesktopHands
  guard: DesktopGuard
  account: DesktopAccount
  tell: TellStopped
  timers: Timers
  policy: KeeperPolicy
}>

export class Keeper {
  readonly holds: Holds
  readonly acting: Acting
  private readonly locks: StopLocks
  readonly off: WaysOff
  private readonly parts: Parts
  private readonly apps = new Map<string, string>()
  private reading: Promise<boolean> | undefined
  private readonly leaving = new Set<() => void>()
  private resting = false
  private over = false
  /** How often the person stopped everything: what was seen before the last time is not known to be so still. */
  stops = 0

  constructor(parts: Parts) {
    const { hands, guard, account, tell, timers, policy } = parts
    this.parts = parts
    this.holds = new Holds(account, timers, () => this.changed())
    const { holds } = this
    const locked = () => this.locks.may !== 'yes'
    this.off = new WaysOff(account, timers)
    this.acting = new Acting({ hands, holds, timers, policy, locked, off: this.off })
    const cut = () => {
      this.stops += 1
      const { scopes, over } = this.acting.cut(null, 'locked')
      holds.apply({ kind: 'stopped' })
      const all = new Set([...scopes, ...holds.all.map(([, scope]) => scope)])
      return { scopes: [...all], over }
    }
    this.locks = new StopLocks({ account, guard, timers, cut, tell })
    guard.listen(event => {
      if (this.over) return
      if (event.kind === 'lost') {
        // A batch between two steps would not notice, and go on where others may be by then.
        this.acting.cut(null, 'helper')
        holds.apply({ kind: 'helper-lost' })
      }
      void this.locks.heard(event)
    })
  }

  get locked(): boolean {
    return this.locks.may === 'locked'
  }

  /** Reads what the one before left, so that a lock stands before anybody asks. False: it cannot be read, or is another's. */
  async begin(): Promise<boolean> {
    if (this.over) return false
    this.reading ??= this.read()
    return this.reading
  }
  private async read(): Promise<boolean> {
    const { account, guard, timers } = this.parts
    const kept = await account.read().catch(() => undefined)
    if (kept === undefined) {
      this.reading = undefined
      return false
    }
    this.holds.apply({ kind: 'read', rows: kept.windows, now: timers.now() })
    this.off.read(kept.ways)
    this.locks.read(kept.locks, await guard.boxed())
    return true
  }

  end(): void {
    this.over = this.holds.over = this.locks.over = this.off.over = true
    this.acting.cut(null, 'helper')
  }

  names(run: string, app: string): void {
    this.apps.set(run, app)
  }

  /** True once nothing of the scope can come any more; `replaced` takes the place of the helper of before. */
  async release(scope: string, replaced: () => Promise<boolean>): Promise<boolean> {
    const { over } = this.acting.cut(scope, 'closed')
    if (!(await this.begin())) return false
    const { timers, policy } = this.parts
    // What it asked for may hold no window yet, such as an application that is being started.
    const quiet = new Promise<boolean>(done => {
      const late = timers.after(policy.releaseMs, () => done(false))
      void over.then(() => (late(), done(true)))
    })
    const replaces = this.replaces(scope, replaced)
    this.leaving.add(replaces)
    const left = await this.holds.left(scope, policy.releaseMs)
    this.leaving.delete(replaces)
    return left && quiet
  }
  /** What a helper of before may still do is known only by taking its place, and it may fall while the scope leaves. */
  private replaces(scope: string, replaced: () => Promise<boolean>): () => void {
    let asked = false
    return () => {
      if (asked || !this.holds.orphan) return
      if (!this.holds.all.some(([, owner]) => owner === scope)) return
      asked = true
      void replaced()
        .catch(() => false)
        .then(ready => {
          asked = !ready
          if (ready) this.holds.apply({ kind: 'orphan-gone' })
        })
    }
  }

  private changed(): void {
    const { guard, timers, policy } = this.parts
    for (const replaces of this.leaving) replaces()
    const { all } = this.holds
    const runs = new Set(all.map(([window]) => window.slice(0, window.lastIndexOf('|'))))
    for (const run of this.apps.keys()) if (!runs.has(run)) this.apps.delete(run)
    guard.shows({ windows: all.length, apps: [...new Set(this.apps.values())] })
    if (this.resting || all.length === 0) return
    this.resting = true
    timers.after(REST_LOOK_MS, () => {
      this.resting = false
      this.holds.apply({ kind: 'idle', before: timers.now() - policy.restMs })
    })
  }
}
