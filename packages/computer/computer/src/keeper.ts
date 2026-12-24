import type { DesktopAccount } from './account.ts'
import { Acting } from './acting.ts'
import type { DesktopGuard } from './guard.ts'
import type { DesktopHands } from './hands.ts'
import { Holds } from './holds.ts'
import type { ActingPolicy } from './run.ts'
import { StopLocks, type TellStopped } from './stop.ts'
import type { Timers } from './timers.ts'

const REST_LOOK_MS = 60_000

export type KeeperPolicy = ActingPolicy &
  Readonly<{
    /** A window nothing was done in for so long is anybody's again. */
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

/** Whose the windows are, whose turn it is and what the person stopped, on one account that outlives this process. */
export class Keeper {
  readonly holds: Holds
  readonly acting: Acting
  private readonly locks: StopLocks
  private readonly parts: Parts
  private readonly apps = new Map<string, string>()
  private reading: Promise<boolean> | undefined
  private resting = false

  constructor(parts: Parts) {
    const { hands, guard, account, tell, timers, policy } = parts
    this.parts = parts
    this.holds = new Holds(account, timers, () => this.changed())
    const { holds } = this
    const locked = () => this.locks.may !== 'yes'
    this.acting = new Acting({ hands, holds, timers, policy, locked })
    const cut = () => {
      const { scopes, over } = this.acting.cut(null, 'locked')
      const all = new Set([...scopes, ...holds.all.map(([, scope]) => scope)])
      return { scopes: [...all], over }
    }
    this.locks = new StopLocks({ account, guard, timers, cut, tell })
    guard.listen(event => {
      if (event.kind === 'lost') holds.apply({ kind: 'helper-lost' })
      void this.locks.heard(event)
    })
  }

  get locked(): boolean {
    return this.locks.may === 'locked'
  }

  /** Reads what the one before left, so that a lock stands before anybody asks for anything. False: it cannot be read. */
  begin(): Promise<boolean> {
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
    this.locks.read(kept.locks, await guard.boxed())
    return true
  }

  /** Another keeps all this from now on. */
  end(): void {
    this.holds.over = this.locks.over = true
  }

  names(run: string, app: string): void {
    this.apps.set(run, app)
  }

  /** True once nothing of the scope can come any more; `replaced` takes the place of the helper of before. */
  async release(scope: string, replaced: () => Promise<boolean>): Promise<boolean> {
    this.acting.cut(scope, 'closed')
    if (!(await this.begin())) return false
    const leaving = this.holds.left(scope, this.parts.policy.releaseMs)
    // What the helper of before may still do is known only by taking its place.
    if (this.holds.orphan && (await replaced())) this.holds.apply({ kind: 'orphan-gone' })
    return leaving
  }

  private changed(): void {
    const { guard, timers, policy } = this.parts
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
