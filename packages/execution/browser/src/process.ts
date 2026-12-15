import type {
  BrowserBackend,
  BrowserDriver,
  BrowserPolicy,
  ProcessLease,
  SeatTrip,
  Timers,
} from './backend.ts'

export type Up = {
  readonly kind: 'up'
  readonly driver: BrowserDriver
  readonly generation: number
}
type Phase =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'starting'
      readonly ready: Promise<Up | Refused>
      readonly abort: AbortController
    }
  | Up
  | { readonly kind: 'ending'; readonly done: Promise<void> }
export type Refused = 'capacity' | 'unavailable'

const NONE: Phase = { kind: 'none' }
export const quietly = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    () => undefined,
  )

/** The one browser process of a tenant: the seat is taken before it starts and given back after it ended;
 * one start serves everyone who asks while it runs; the tripwire stops it in any phase and for good. */
export class BrowserProcess {
  private phase: Phase = NONE
  private generations = 0
  private idle: (() => void) | undefined
  tripped: SeatTrip | undefined
  stopped = false

  private readonly backend: BrowserBackend
  private readonly lease: ProcessLease
  private readonly policy: BrowserPolicy
  private readonly timers: Timers
  /** No tab is open and no open was accepted. */
  private readonly quiet: () => boolean
  /** Every tab the process had is gone with it. */
  private readonly ended: () => void

  constructor(parts: {
    readonly backend: BrowserBackend
    readonly lease: ProcessLease
    readonly policy: BrowserPolicy
    readonly timers: Timers
    readonly quiet: () => boolean
    readonly ended: () => void
  }) {
    this.backend = parts.backend
    this.lease = parts.lease
    this.policy = parts.policy
    this.timers = parts.timers
    this.quiet = parts.quiet
    this.ended = parts.ended
  }

  get issued(): number {
    return this.generations
  }

  current(): Up | undefined {
    return this.phase.kind === 'up' ? this.phase : undefined
  }

  ensureUp(): Promise<Up | Refused> {
    if (this.stopped || this.tripped !== undefined) return Promise.resolve('unavailable')
    const phase = this.phase
    switch (phase.kind) {
      case 'up':
        return Promise.resolve(phase)
      case 'starting':
        return phase.ready
      case 'ending':
        return phase.done.then(() => this.ensureUp())
      case 'none': {
        const abort = new AbortController()
        const ready = this.launch(abort)
        this.phase = { kind: 'starting', ready, abort }
        return ready
      }
    }
  }

  private async launch(abort: AbortController): Promise<Up | Refused> {
    const leased = await this.lease.acquire().catch(() => 'unreachable' as const)
    if (leased !== 'held') {
      this.phase = NONE
      return leased === 'full' ? 'capacity' : 'unavailable'
    }
    let driver = abort.signal.aborted ? undefined : await this.start(abort)
    if (
      driver !== undefined &&
      (abort.signal.aborted || this.stopped || this.tripped !== undefined)
    ) {
      await quietly(driver.stop())
      await driver.ended
      driver = undefined
    }
    if (driver === undefined) {
      await quietly(this.lease.release())
      this.phase = NONE
      return 'unavailable'
    }
    this.generations += 1
    const up: Up = { kind: 'up', driver, generation: this.generations }
    this.phase = up
    void driver.ended.then(() => this.gone(up))
    this.considerIdle()
    return up
  }

  private async start(abort: AbortController): Promise<BrowserDriver | undefined> {
    const started = await this.backend
      .start({ tripped: which => this.trip(which), signal: abort.signal })
      .catch((): { readonly unavailable: string; readonly tripped?: SeatTrip } => ({
        unavailable: 'the backend failed to start',
      }))
    if (!('unavailable' in started)) return started
    if (started.tripped !== undefined) this.tripped ??= started.tripped
    return undefined
  }

  private gone(up: Up): void {
    if (this.phase !== up) return
    this.ended()
    const ending = {
      kind: 'ending' as const,
      done: quietly(this.lease.release()).then(() => {
        if (this.phase === ending) this.phase = NONE
      }),
    }
    this.phase = ending
    this.considerIdle()
  }

  trip(which: SeatTrip): void {
    if (this.tripped !== undefined) return
    this.tripped = which
    if (this.phase.kind === 'up') void quietly(this.phase.driver.stop())
    else if (this.phase.kind === 'starting') this.phase.abort.abort()
  }

  /** Stops the process after it stayed quiet for the idle time; anything accepted meanwhile keeps it. */
  considerIdle(): void {
    if (this.phase.kind !== 'up' || !this.quiet()) {
      this.idle?.()
      this.idle = undefined
      return
    }
    this.idle ??= this.timers.after(this.policy.idleStopMs, () => {
      this.idle = undefined
      if (this.phase.kind === 'up' && this.quiet()) void quietly(this.phase.driver.stop())
    })
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.phase.kind === 'starting') {
      this.phase.abort.abort()
      await this.phase.ready
    }
    if (this.phase.kind === 'up') {
      const { driver } = this.phase
      await quietly(driver.stop())
      await driver.ended
    }
    if (this.phase.kind === 'ending') await this.phase.done
  }
}
