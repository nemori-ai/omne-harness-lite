import type { DesktopAccount } from './account.ts'
import { InStep } from './in-step.ts'
import type { Timers } from './timers.ts'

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

type Lock = {
  readonly name: string
  owed: readonly string[]
  /** When the last key has gone by of what it cut. */
  readonly over: Promise<unknown>
  going: Promise<void> | undefined
}

export const isAppLock = (lock: string): boolean => lock.startsWith(MARK)

/** The locks a person put on one application each. The program that acts has none of them: whoever keeps this account asks
 * before each step. */
export class AppLocks {
  private readonly deps: AppLockDeps
  private readonly all = new Map<string, Lock>()
  private readonly disk: InStep<readonly string[]>
  private made = 0
  private isOver = false

  constructor(deps: AppLockDeps) {
    this.deps = deps
    this.disk = new InStep((name, owed) => deps.account.lock(name, owed), deps.timers)
  }

  read(locks: Readonly<Record<string, readonly string[]>>): void {
    for (const [name, owed] of Object.entries(locks)) {
      const run = name.slice(MARK.length, name.lastIndexOf('|'))
      const lock: Lock = { name, owed, over: Promise.resolve(), going: undefined }
      this.disk.read(name, owed)
      this.all.set(run, lock)
      void this.tell(run, lock).catch(() => undefined)
    }
  }
  end(): void {
    this.isOver = true
    this.disk.end()
  }
  has(run: string): boolean {
    return this.all.has(run)
  }
  get runs(): readonly string[] {
    return [...this.all.keys()]
  }

  /** Answers once nothing more goes to the application and the disk has the lock. */
  async lock(run: string): Promise<void> {
    for (let known = this.all.get(run); known?.going !== undefined; known = this.all.get(run))
      await known.going
    const { name, over } = this.all.get(run) ?? this.putOn(run)
    await Promise.all([over, this.disk.there(name)])
  }
  private putOn(run: string): Lock {
    const name = `${MARK}${run}|${this.deps.tenure}.${String((this.made += 1))}`
    const { scopes, over } = this.deps.cut(run)
    const lock: Lock = { name, owed: scopes, over, going: undefined }
    this.all.set(run, lock)
    void this.disk.put(name, lock.owed).catch(() => undefined)
    this.deps.changed()
    void this.tell(run, lock).catch(() => undefined)
    return lock
  }
  /** It is off here only once it is off the disk too, or it would come back with the next one who keeps this. */
  async unlock(run: string): Promise<void> {
    const lock = this.all.get(run)
    if (lock !== undefined) await (lock.going ??= this.goes(run, lock))
  }
  private async goes(run: string, lock: Lock): Promise<void> {
    await this.disk.put(lock.name, null)
    this.all.delete(run)
    this.deps.changed()
  }

  private async tell(run: string, lock: Lock): Promise<void> {
    await lock.over
    await this.disk.there(lock.name)
    const stands = () => !this.isOver && lock.going === undefined
    while (stands() && lock.owed.length > 0) {
      for (const scope of lock.owed) {
        if (!(await this.deps.tell(scope, run, lock.name).catch(() => false))) continue
        lock.owed = lock.owed.filter(one => one !== scope)
      }
      if (!stands()) return
      await this.disk.put(lock.name, lock.owed)
      if (lock.owed.length > 0)
        await new Promise<void>(done => void this.deps.timers.after(TELL_AGAIN_MS, done))
    }
  }
}
