import type {
  BrowserBackend,
  BrowserDriver,
  BrowserPolicy,
  ProcessLease,
  SeatTrip,
  Timers,
} from './backend.ts'
import {
  PROCESS_START,
  stepPhase,
  type ProcessEffect,
  type ProcessEvent,
  type ProcessState,
} from './process-phase.ts'

export type Up = {
  readonly kind: 'up'
  readonly driver: BrowserDriver
  readonly generation: number
}
export type Refused = 'capacity' | 'unavailable'

export const quietly = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    () => undefined,
  )

type Launch = {
  readonly ready: Promise<Up | Refused>
  readonly settle: (answer: Up | Refused) => void
  readonly abort: AbortController
}

/** The one browser process of a tenant: one start serves all who ask; the tripwire stops it for good. */
export class BrowserProcess {
  private state: ProcessState = PROCESS_START
  private up: Up | undefined
  private launching: Launch | undefined
  private ending: Promise<void> | undefined
  private idle: (() => void) | undefined
  tripped: SeatTrip | undefined

  private readonly backend: BrowserBackend
  private readonly lease: ProcessLease
  private readonly policy: BrowserPolicy
  private readonly timers: Timers
  /** No tab is open and no open was accepted. */
  private readonly quiet: () => boolean
  /** Every tab the process had is gone with it. */
  private readonly ended: () => void
  private readonly settle: (driver: BrowserDriver) => Promise<void>

  constructor(parts: {
    readonly backend: BrowserBackend
    readonly lease: ProcessLease
    readonly policy: BrowserPolicy
    readonly timers: Timers
    readonly quiet: () => boolean
    readonly ended: () => void
    readonly settle: (driver: BrowserDriver) => Promise<void>
  }) {
    this.backend = parts.backend
    this.lease = parts.lease
    this.policy = parts.policy
    this.timers = parts.timers
    this.quiet = parts.quiet
    this.ended = parts.ended
    this.settle = parts.settle
  }

  get issued(): number {
    return this.state.issued
  }

  get stopped(): boolean {
    return this.state.stopped
  }

  current(): Up | undefined {
    return this.state.phase === 'up' ? this.up : undefined
  }

  private apply(event: ProcessEvent): ProcessEffect {
    const { state, effect } = stepPhase(this.state, event)
    this.state = state
    return effect
  }

  ensureUp(): Promise<Up | Refused> {
    const effect = this.apply({ kind: 'ensure' })
    switch (effect.do) {
      case 'current':
        return Promise.resolve(this.up as Up)
      case 'join':
        return (this.launching as Launch).ready
      case 'after-ending':
        return (this.ending as Promise<void>).then(() => this.ensureUp())
      case 'lease': {
        let settle: (answer: Up | Refused) => void = () => {}
        const ready = new Promise<Up | Refused>(resolve => (settle = resolve))
        const launch = { ready, settle, abort: new AbortController() }
        this.launching = launch
        void this.launch(launch)
        return ready
      }
      default:
        return Promise.resolve('unavailable')
    }
  }

  private async launch(launch: Launch): Promise<void> {
    const leased = await this.lease.acquire().catch(() => 'unreachable' as const)
    const next = this.apply({ kind: 'leased', answer: leased })
    if (next.do === 'answer')
      return this.answer(launch, next.answer === 'up' ? 'unavailable' : next.answer)
    if (next.do === 'release') return this.giveBack(launch)
    const driver = await this.start(launch.abort)
    const after = this.apply({ kind: 'started', ok: driver !== undefined })
    if (driver === undefined || after.do === 'release') return this.giveBack(launch)
    if (after.do === 'stop-started') {
      await quietly(driver.stop())
      await driver.ended
      this.apply({ kind: 'start-stopped' })
      return this.giveBack(launch)
    }
    const up: Up = { kind: 'up', driver, generation: this.state.generation }
    this.up = up
    void driver.ended.then(() => this.gone())
    this.answer(launch, up)
    this.considerIdle()
  }

  private answer(launch: Launch, answer: Up | Refused): void {
    if (this.launching === launch) this.launching = undefined
    launch.settle(answer)
  }

  private async giveBack(launch: Launch): Promise<void> {
    await quietly(this.lease.release())
    this.apply({ kind: 'released' })
    this.answer(launch, 'unavailable')
  }

  private async start(abort: AbortController): Promise<BrowserDriver | undefined> {
    const started = await this.backend
      .start({ tripped: which => this.trip(which), signal: abort.signal })
      .catch(() => undefined)
    if (started === undefined) return undefined
    if (!('unavailable' in started)) return started
    if (started.tripped !== undefined) this.trip(started.tripped)
    return undefined
  }

  private gone(): void {
    if (this.apply({ kind: 'gone' }).do !== 'end') return
    this.up = undefined
    this.ended()
    const ending = quietly(this.lease.release()).then(() => {
      this.apply({ kind: 'released' })
      if (this.ending === ending) this.ending = undefined
    })
    this.ending = ending
    this.considerIdle()
  }

  trip(which: SeatTrip): void {
    if (this.tripped !== undefined) return
    this.tripped = which
    this.halt(this.apply({ kind: 'trip' }))
  }

  private halt(effect: ProcessEffect): void {
    if (effect.do === 'abort') this.launching?.abort.abort()
    else if (effect.do === 'stop-up' && this.up !== undefined) void quietly(this.up.driver.stop())
  }

  /** Stops the process after it stayed quiet for the idle time. Whatever ends the quiet or the process
   * comes back here first, so a timer that fires finds both as they were when it was set. */
  considerIdle(): void {
    const up = this.current()
    if (up === undefined || !this.quiet()) {
      this.idle?.()
      this.idle = undefined
      return
    }
    this.idle ??= this.timers.after(this.policy.idleStopMs, () => {
      this.idle = undefined
      void quietly(
        this.settle(up.driver).then(() => {
          const effect = this.apply({
            kind: 'idle',
            generation: up.generation,
            quiet: this.quiet(),
          })
          return effect.do === 'stop-up' ? up.driver.stop() : undefined
        }),
      )
    })
  }

  async stop(): Promise<void> {
    const effect = this.apply({ kind: 'stop' })
    const launch = this.launching
    if (effect.do === 'abort' && launch !== undefined) {
      launch.abort.abort()
      await launch.ready
    }
    const up = this.current()
    if (effect.do === 'settle-stop' && up !== undefined) {
      await quietly(this.settle(up.driver))
      await quietly(up.driver.stop())
      await up.driver.ended
    }
    if (this.ending !== undefined) await this.ending
  }
}
