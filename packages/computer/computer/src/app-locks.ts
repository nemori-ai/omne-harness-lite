import type { DesktopAccount } from './account.ts'
import type { Timers } from './timers.ts'

const AGAIN_MS = 1000
const TELL_AGAIN_MS = 5000
const MARK = 'app|'

export type AppLockDeps = Readonly<{
  account: Pick<DesktopAccount, 'lock'>
  timers: Timers
  tenure: string
  /** Ends what is under way in an application: whom it touches, and when the last of it has gone by. */
  cut: (run: string) => Readonly<{ scopes: readonly string[]; over: Promise<unknown> }>
  /** False: it could not be told. */
  tell: (scope: string, run: string, lock: string) => Promise<boolean>
  changed: () => void
}>

type Lock = { readonly name: string; owed: readonly string[]; written: Promise<void> }

export const isAppLock = (lock: string): boolean => lock.startsWith(MARK)

/** The locks a person put on one application each. The program that acts has none of them: whoever keeps this account asks
 * before each step. */
export class AppLocks {
  private readonly deps: AppLockDeps
  private readonly all = new Map<string, Lock>()
  private made = 0
  over = false

  constructor(deps: AppLockDeps) {
    this.deps = deps
  }

  read(locks: Readonly<Record<string, readonly string[]>>): void {
    for (const [name, owed] of Object.entries(locks)) {
      const run = name.slice(MARK.length, name.lastIndexOf('|'))
      const lock: Lock = { name, owed, written: Promise.resolve() }
      this.all.set(run, lock)
      void this.tell(run, lock, Promise.resolve())
    }
  }
  has(run: string): boolean {
    return this.all.has(run)
  }
  get runs(): readonly string[] {
    return [...this.all.keys()]
  }

  /** Answers once nothing more goes to the application and the disk has the lock. */
  async lock(run: string): Promise<void> {
    const known = this.all.get(run)
    if (known !== undefined) return known.written
    const name = `${MARK}${run}|${this.deps.tenure}.${String((this.made += 1))}`
    const { scopes, over } = this.deps.cut(run)
    const lock: Lock = { name, owed: scopes, written: Promise.resolve() }
    lock.written = this.kept(() => this.deps.account.lock(name, lock.owed))
    this.all.set(run, lock)
    this.deps.changed()
    void this.tell(run, lock, over)
    await Promise.all([over, lock.written])
  }
  /** It is off here only once it is off the disk too, or it would come back with the next one who keeps this. */
  async unlock(run: string): Promise<void> {
    const lock = this.all.get(run)
    if (lock === undefined) return
    await lock.written
    await this.kept(() => this.deps.account.lock(lock.name, null))
    if (this.all.get(run) !== lock) return
    this.all.delete(run)
    this.deps.changed()
  }

  private async kept(write: () => Promise<boolean>): Promise<void> {
    while (!this.over && !(await write().catch(() => false))) await this.waits(AGAIN_MS)
  }
  private waits(ms: number): Promise<void> {
    return new Promise(done => void this.deps.timers.after(ms, done))
  }
  private async tell(run: string, lock: Lock, over: Promise<unknown>): Promise<void> {
    await over
    await lock.written
    const stands = () => !this.over && this.all.get(run) === lock
    while (stands() && lock.owed.length > 0) {
      for (const scope of lock.owed) {
        if (!(await this.deps.tell(scope, run, lock.name).catch(() => false))) continue
        lock.owed = lock.owed.filter(one => one !== scope)
      }
      if (!stands()) return
      lock.written = this.kept(() => this.deps.account.lock(lock.name, lock.owed))
      await lock.written
      if (lock.owed.length > 0) await this.waits(TELL_AGAIN_MS)
    }
  }
}
