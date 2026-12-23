import {
  HOLD_START,
  mayAct,
  stepHold,
  type HoldEffect,
  type HoldEvent,
  type HoldState,
} from './window-hold.ts'
import type { Timers } from './timers.ts'

/** Whose windows are, on a disk that outlives this process. A write by one who no longer keeps it is refused. */
export interface HoldAccount {
  read(): Promise<Readonly<Record<string, string>> | undefined>
  write(window: string, owner: string | null): Promise<boolean>
}

const AGAIN_MS = 1000

/** The account of the windows, kept in step with the disk. */
export class Holds {
  private state: HoldState = HOLD_START
  private reading: Promise<void> | undefined
  private readonly settling = new Set<() => void>()
  private readonly account: HoldAccount
  private readonly timers: Timers
  /** Told of what the events came to, apart from the writes. */
  private readonly told: (effect: HoldEffect) => void

  constructor(account: HoldAccount, timers: Timers, told: (effect: HoldEffect) => void = () => {}) {
    this.account = account
    this.timers = timers
    this.told = told
  }

  /** False while the disk cannot be read: nobody knows then whose anything is. */
  async ready(): Promise<boolean> {
    this.reading ??= this.read()
    await this.reading
    if (!this.state.read) this.reading = undefined
    return this.state.read
  }
  private async read(): Promise<void> {
    const rows = await this.account.read().catch(() => undefined)
    if (rows !== undefined) this.apply({ kind: 'read', rows, now: this.timers.now() })
  }

  apply(event: HoldEvent): readonly HoldEffect[] {
    const { state, effects } = stepHold(this.state, event)
    this.state = state
    for (const effect of effects) {
      if (effect.do === 'write') void this.write(effect)
      else this.told(effect)
    }
    for (const settled of this.settling) settled()
    return effects
  }
  private async write({ window, owner, again }: Extract<HoldEffect, { do: 'write' }>) {
    if (again) await new Promise<void>(done => void this.timers.after(AGAIN_MS, done))
    const well = await this.account.write(window, owner).catch(() => false)
    this.apply({ kind: well ? 'written' : 'not-written', window })
  }

  may(window: string, scope: string): ReturnType<typeof mayAct> {
    return mayAct(this.state, window, scope)
  }
  /** Waits while the disk has it not yet; true once it has. */
  async kept(window: string, scope: string, withinMs: number): Promise<boolean> {
    if (this.may(window, scope) !== 'not-kept') return true
    return new Promise(resolve => {
      const end = (well: boolean) => {
        this.settling.delete(settled)
        cancel()
        resolve(well)
      }
      const settled = () => {
        if (this.may(window, scope) !== 'not-kept') end(true)
      }
      const cancel = this.timers.after(withinMs, () => end(false))
      this.settling.add(settled)
    })
  }
}
