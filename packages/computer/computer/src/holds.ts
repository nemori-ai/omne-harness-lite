import {
  HOLD_START,
  mayAct,
  stepHold,
  type HoldEffect,
  type HoldEvent,
  type HoldState,
} from './window-hold.ts'
import type { DesktopAccount } from './account.ts'
import type { Timers } from './timers.ts'

const AGAIN_MS = 1000

/** The account of the windows, kept in step with the disk. */
export class Holds {
  private state: HoldState = HOLD_START
  private readonly settling = new Set<() => void>()
  private readonly account: DesktopAccount
  private readonly timers: Timers
  private readonly changed: () => void
  /** Another keeps the account now: what this one still wants written is no longer wanted. */
  over = false

  constructor(account: DesktopAccount, timers: Timers, changed: () => void) {
    this.account = account
    this.timers = timers
    this.changed = changed
  }

  get orphan(): boolean {
    return this.state.orphan
  }
  get all(): readonly (readonly [string, string])[] {
    return Object.entries(this.state.windows).flatMap(([window, { owner }]) =>
      owner === null ? [] : [[window, owner] as const],
    )
  }

  apply(event: HoldEvent): readonly HoldEffect[] {
    const { state, effects } = stepHold(this.state, event)
    this.state = state
    for (const effect of effects) if (effect.do === 'write') void this.write(effect)
    for (const settled of this.settling) settled()
    this.changed()
    return effects
  }
  private async write({ window, owner, again }: Extract<HoldEffect, { do: 'write' }>) {
    if (again) await new Promise<void>(done => void this.timers.after(AGAIN_MS, done))
    if (this.over) return
    const well = await this.account.window(window, owner).catch(() => false)
    this.apply({ kind: well ? 'written' : 'not-written', window })
  }

  may(window: string, scope: string): ReturnType<typeof mayAct> {
    return mayAct(this.state, window, scope)
  }
  /** Waits while the disk has it not yet; true once it has. */
  kept(window: string, scope: string, withinMs: number): Promise<boolean> {
    return this.until(() => this.may(window, scope) !== 'not-kept', withinMs)
  }
  /** Lets go of all a scope has; true once no key of it can come and the disk says so too. */
  left(scope: string, withinMs: number): Promise<boolean> {
    this.apply({ kind: 'leave', scope })
    return this.until(() => !this.state.leaving.includes(scope), withinMs)
  }
  private async until(so: () => boolean, withinMs: number): Promise<boolean> {
    if (so()) return true
    return new Promise(resolve => {
      const end = (well: boolean) => {
        this.settling.delete(settled)
        cancel()
        resolve(well)
      }
      const settled = () => {
        if (so()) end(true)
      }
      const cancel = this.timers.after(withinMs, () => end(false))
      this.settling.add(settled)
    })
  }
}
