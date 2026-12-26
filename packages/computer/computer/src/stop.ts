import type { DesktopAccount, Kept } from './account.ts'
import type { DesktopGuard, GuardEvent } from './guard.ts'
import {
  LOCKS_START,
  mayServe,
  stepLocks,
  type Lock,
  type LockEffect,
  type LockEvent,
} from './locks.ts'
import type { Timers } from './timers.ts'

const AGAIN_MS = 1000
const START_AGAIN_MS = 5000
const TELL_AGAIN_MS = 5000

/** Ends what is under way: whom it touches, and when the last key of it has gone by. */
export type Cutting = () => Readonly<{ scopes: readonly string[]; over: Promise<unknown> }>
/** Tells a session that the person stopped it. Told again under the same lock it is one word; false: it could not be told. */
export type TellStopped = (scope: string, lock: string) => Promise<boolean>

type Deps = Readonly<{
  account: DesktopAccount
  guard: DesktopGuard
  timers: Timers
  cut: Cutting
  tell: TellStopped
  changed: () => void
}>

/** The locks a person put on everything, kept in step with the disk and with the program that acts. */
export class StopLocks {
  private state = LOCKS_START
  private readonly owed = new Map<string, readonly string[]>()
  private cut: ReturnType<Cutting> = { scopes: [], over: Promise.resolve() }
  private readonly deps: Deps
  over = false

  constructor(deps: Deps) {
    this.deps = deps
  }

  get may(): ReturnType<typeof mayServe> {
    return mayServe(this.state)
  }

  read(locks: Kept['locks'], boxed: boolean): void {
    for (const [lock, owed] of Object.entries(locks)) this.owed.set(lock, owed)
    this.apply({ kind: 'read', locks: Object.keys(locks), boxed })
    for (const lock of Object.keys(locks)) void this.tell(lock)
  }

  async heard(event: GuardEvent): Promise<void> {
    switch (event.kind) {
      case 'here':
        return this.apply({ kind: 'helper-here', boxed: event.boxed })
      case 'lost':
        this.apply({ kind: 'helper-lost', boxed: false })
        // The next one may be here before the disk has said what this one left.
        if ((await this.deps.guard.boxed()) && this.state.helper === 'none')
          this.apply({ kind: 'helper-lost', boxed: true })
        return
      default:
        return this.apply(event)
    }
  }

  private apply(event: LockEvent): void {
    const { state, effects } = stepLocks(this.state, event)
    const before = this.may
    this.state = state
    if (this.may !== before) this.deps.changed()
    for (const effect of effects) this.follow(effect)
  }
  private follow(effect: LockEffect): void {
    if (this.over) return
    const { guard, account } = this.deps
    switch (effect.do) {
      case 'cut':
        return void (this.cut = this.deps.cut())
      case 'start-helper':
        return void guard
          .start()
          .catch(() => this.later(START_AGAIN_MS, () => this.apply({ kind: 'not-started' })))
      case 'write':
        this.owed.set(effect.lock, this.owed.get(effect.lock) ?? this.cut.scopes)
        return void this.written(
          effect.lock,
          account.lock(effect.lock, this.owed.get(effect.lock)!),
        )
      case 'erase':
        // Nothing of this lock is written after this, or it would come back with the next holder.
        this.owed.delete(effect.lock)
        return void this.erased(effect.lock, account.lock(effect.lock, null))
      case 'mark':
        return this.asked('sent', () => guard.mark(effect.lock), {
          kind: 'stands',
          lock: effect.lock,
        })
      case 'clear':
        return this.asked('clearing', () => guard.clear(effect.lock), {
          kind: 'cleared',
          lock: effect.lock,
        })
      case 'unbox':
        return void guard.unbox(effect.lock).catch(() => undefined)
      case 'lifted':
        return undefined
    }
  }

  private asked(
    mark: Lock['mark'],
    ask: () => Promise<void>,
    then: Extract<LockEvent, { lock: string }>,
  ): void {
    const again = () => {
      if (this.state.locks[then.lock]?.mark === mark) this.asked(mark, ask, then)
    }
    ask().then(
      () => this.apply(then),
      () => this.later(AGAIN_MS, again),
    )
  }
  private later(ms: number, then: () => void): void {
    this.deps.timers.after(ms, () => {
      if (!this.over) then()
    })
  }
  private async written(lock: string, writing: Promise<boolean>): Promise<void> {
    if (await writing.catch(() => false)) {
      this.apply({ kind: 'written', lock })
      return this.tell(lock)
    }
    this.later(AGAIN_MS, () => this.apply({ kind: 'not-written', lock }))
  }
  private async erased(lock: string, erasing: Promise<boolean>): Promise<void> {
    if (await erasing.catch(() => false)) return this.apply({ kind: 'erased', lock })
    this.later(AGAIN_MS, () => this.apply({ kind: 'not-erased', lock }))
  }

  /** Not before the last key has gone by: what a session is told is that it was stopped, not that it will be. */
  private async tell(lock: string): Promise<void> {
    await this.cut.over
    for (const scope of this.owed.get(lock) ?? []) {
      const told = await this.deps.tell(scope, lock).catch(() => false)
      const rest = this.owed.get(lock)
      if (rest === undefined) return
      if (!told) continue
      const left = rest.filter(one => one !== scope)
      this.owed.set(lock, left)
      await this.deps.account.lock(lock, left).catch(() => false)
    }
    if ((this.owed.get(lock) ?? []).length > 0)
      this.later(TELL_AGAIN_MS, () => void this.tell(lock))
  }
}
