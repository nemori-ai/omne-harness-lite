import type { DomainRef, TenantDomainLookup } from '@omne-harness/sql-contract'
import type { StandingDestinationResolver } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { pauseAfterFailures } from '../../retry-pause.ts'
import { monotonicClock } from '../../shutdown.ts'
import type { StopResult } from '../../types.ts'
import { HolderWaits } from './holder-waits.ts'
import type { TenantDomainRegistration } from './tenant-domain-registration-service.ts'
import type {
  TenantAssetsAccess,
  TenantGovernanceAssembly,
  TenantSettingsAccess,
} from './tenant-runtime.ts'

type Opened = Awaited<ReturnType<TenantGovernanceAssembly['open']>>
type Runtime = Extract<Opened, { kind: 'created' }>

export type TenantGovernanceOpenFailure = Readonly<{
  tenantRef: string
  phase: string
  reason: string
  failures: number
  againInMs: number
}>

type Options = Readonly<{
  domains: TenantDomainLookup
  registration?(): TenantDomainRegistration | undefined
  prepare(tenantRef: string, domain: DomainRef): TenantGovernanceAssembly
  retryPauseMs?(failures: number): number
  holderWaitMs?: number
  now?(): number
  report?(failure: TenantGovernanceOpenFailure): void
}>

type Entry = {
  domain: DomainRef
  assembly: TenantGovernanceAssembly
  opening?: Promise<Opened | undefined>
  spent?: { retryAt: number }
}
/** Every close writes to the one store: the time a runtime may take to close is its own, not spent waiting behind the other tenants. */
const CLOSED_AT_ONCE = 8
/** A close that found its store away for a moment is asked again after this long. */
const CLOSED_AGAIN_MS = 100

const unavailable = () => ({ kind: 'unavailable' as const, diagnostic: 'tenant-governance-route' })

export class TenantGovernanceHost {
  private readonly options: Options
  private readonly entries = new Map<string, Promise<Entry | undefined>>()
  private readonly failures = new Map<string, number>()
  private readonly preparePauses = new Map<string, number>()
  private readonly renewals = new WeakMap<Entry, Promise<Entry | undefined>>()
  private readonly claims = new Set<string>()
  private readonly leaving = new Map<string, Entry>()
  private readonly waits: HolderWaits
  private closing = false
  private stopping: Promise<StopResult> | undefined
  readonly destination: StandingDestinationResolver

  constructor(options: Options) {
    this.options = { ...options }
    this.waits = new HolderWaits(options.holderWaitMs ?? 0)
    this.destination = {
      seal: async reservation => {
        const { scopeRef } = reservation.binding
        // What closes waits for the calls it took, and they for this: never for the entry that comes after it.
        const entry = this.leaving.get(scopeRef) ?? (await this.entry(scopeRef))
        return entry?.assembly.destination.seal(reservation) ?? unavailable()
      },
    }
  }

  private now(): number {
    return this.options.now?.() ?? monotonicClock.now()
  }

  private async prepare(tenantRef: string): Promise<Entry | undefined> {
    if (!tenantCodec.parse(tenantRef).ok) return undefined
    const pause = this.preparePauses.get(tenantRef)
    if (pause !== undefined) {
      if (this.now() < pause) return undefined
      this.preparePauses.delete(tenantRef)
    }
    let result: Awaited<ReturnType<TenantDomainLookup['lookup']>>
    try {
      result = await this.options.domains.lookup({ tenant: tenantRef })
    } catch {
      return this.failPrepare(tenantRef, 'lookup', 'threw')
    }
    if (result.kind === 'unregistered') return undefined
    if (result.kind !== 'ready') return this.failPrepare(tenantRef, 'lookup', result.diagnostic)
    const domain = result.domain
    if (domain.scope.kind !== 'tenant' || domain.scope.tenant !== tenantRef) return undefined
    try {
      return { domain: structuredClone(domain), assembly: this.options.prepare(tenantRef, domain) }
    } catch {
      return this.failPrepare(tenantRef, 'prepare', 'threw')
    }
  }

  private failPrepare(tenantRef: string, phase: 'lookup' | 'prepare', reason: string): undefined {
    const againInMs = this.countFailure(tenantRef, phase, reason)
    this.preparePauses.set(tenantRef, this.now() + againInMs)
    return undefined
  }

  private keep(tenantRef: string, pending: Promise<Entry | undefined>): Promise<Entry | undefined> {
    const kept = pending
      .catch(() => undefined)
      .then(entry => {
        if (entry === undefined && this.entries.get(tenantRef) === kept)
          this.entries.delete(tenantRef)
        return entry
      })
    this.entries.set(tenantRef, kept)
    return kept
  }

  private entry(tenantRef: string): Promise<Entry | undefined> {
    return (
      this.entries.get(tenantRef) ??
      this.keep(
        tenantRef,
        Promise.resolve().then(() => this.prepare(tenantRef)),
      )
    )
  }

  private fail(tenantRef: string, entry: Entry, phase: string, reason: string): void {
    entry.spent = { retryAt: this.now() + this.countFailure(tenantRef, phase, reason) }
  }

  private countFailure(tenantRef: string, phase: string, reason: string): number {
    const failures = (this.failures.get(tenantRef) ?? 0) + 1
    this.failures.set(tenantRef, failures)
    const againInMs = Math.max(0, (this.options.retryPauseMs ?? pauseAfterFailures)(failures))
    this.options.report?.({ tenantRef, phase, reason, failures, againInMs })
    return againInMs
  }

  private open(tenantRef: string, entry: Entry): Promise<Opened | undefined> {
    return Promise.resolve()
      .then(() => entry.assembly.open())
      .then(
        result => {
          if (result.kind === 'created') {
            this.failures.delete(tenantRef)
            this.waits.opened(tenantRef)
          } else if (!this.awaited(tenantRef, entry, result)) {
            this.fail(tenantRef, entry, result.phase, result.reason)
            this.waits.end(tenantRef)
          }
          return result
        },
        () => {
          this.fail(tenantRef, entry, 'threw', 'open threw')
          this.waits.end(tenantRef)
          return undefined
        },
      )
  }

  private awaited(tenantRef: string, entry: Entry, result: Opened): boolean {
    if (!('holderOpens' in result)) return false
    if (!this.waits.begin(tenantRef, () => this.refresh(tenantRef))) return false
    entry.spent = { retryAt: Number.POSITIVE_INFINITY }
    return true
  }

  private renew(tenantRef: string, spent: Entry): Promise<Entry | undefined> {
    const known = this.renewals.get(spent)
    if (known !== undefined) return known
    this.leaving.set(tenantRef, spent)
    const renewal = this.keep(
      tenantRef,
      (async () => {
        const closed = await this.left(spent).finally(() => this.leaving.delete(tenantRef))
        if (closed !== undefined && closed.kind !== 'closed') {
          this.renewals.delete(spent)
          this.fail(tenantRef, spent, 'close', `close answered ${closed.kind}`)
          return spent
        }
        return this.prepare(tenantRef)
      })(),
    )
    this.renewals.set(spent, renewal)
    return renewal
  }

  private async left(spent: Entry) {
    const held = await spent.opening
    return held !== undefined && 'close' in held ? held.close() : undefined
  }

  waitNoMore(): void {
    this.waits.close()
  }

  /** True once the host was told to close: an opening in hand should take up nothing more. */
  get halted(): boolean {
    return this.closing
  }

  async runtime(tenantRef: string): Promise<Runtime | undefined> {
    for (;;) {
      const runtime = await this.runtimeAtOnce(tenantRef)
      const wait = runtime === undefined ? this.waits.of(tenantRef) : undefined
      if (wait === undefined) return runtime
      await wait
    }
  }

  async runtimeAtOnce(tenantRef: string): Promise<Runtime | undefined> {
    if (this.closing) return undefined
    let entry = await this.entry(tenantRef)
    if (entry?.spent !== undefined) {
      if (this.now() < entry.spent.retryAt && !this.claims.delete(tenantRef)) return undefined
      entry = await this.renew(tenantRef, entry)
      if (entry?.spent !== undefined) return undefined
    }
    if (!entry || this.closing) return undefined
    entry.opening ??= this.open(tenantRef, entry)
    const result = await entry.opening
    if (result?.kind !== 'created') return undefined
    // A reader the provider left behind, or whose tenant unit came here, is opened anew at once: it is no failure of this process.
    if (await this.outlived(tenantRef, result)) {
      entry.spent = { retryAt: this.now() }
      return this.runtimeAtOnce(tenantRef)
    }
    if (!this.closing) return result
    await result.close()
    return undefined
  }

  async runtimeOfHeld(tenantRef: string): Promise<Runtime | undefined> {
    const runtime = await this.runtimeAtOnce(tenantRef)
    if (runtime !== undefined || this.entries.has(tenantRef)) return runtime
    return (await this.registered(tenantRef)) ? this.runtimeAtOnce(tenantRef) : undefined
  }

  private async outlived(tenantRef: string, result: Runtime): Promise<boolean> {
    const claimed = this.claims.delete(tenantRef) && result.mode === 'reader'
    return claimed || ('superseded' in result && (await result.superseded()))
  }

  /** The tenant unit came to this process: what it keeps of the tenant as a reader opens anew, as the provider. */
  claimed(tenantRef: string): void {
    this.claims.add(tenantRef)
    this.waits.end(tenantRef)
  }

  async refresh(tenantRef: string): Promise<void> {
    const pending = this.entries.get(tenantRef)
    const entry = pending === undefined ? undefined : await pending
    if (entry === undefined || this.closing) return
    const opened = entry.opening === undefined ? undefined : await entry.opening
    if (entry.spent !== undefined) entry.spent.retryAt = this.now()
    else if (opened?.kind === 'created' && 'suspect' in opened) opened.suspect()
    await this.runtimeAtOnce(tenantRef)
  }

  async refreshAll(): Promise<void> {
    await Promise.all([...this.entries.keys()].map(tenantRef => this.refresh(tenantRef)))
  }

  private async registered(tenantRef: string): Promise<boolean> {
    if (this.closing || !tenantCodec.parse(tenantRef).ok) return false
    const registration = this.options.registration?.()
    if (registration === undefined) return true
    try {
      return (await registration.ensure({ tenant: tenantRef })).kind === 'ready'
    } catch {
      return false
    }
  }

  async settings(tenantRef: string): Promise<TenantSettingsAccess | undefined> {
    return (await this.opened(tenantRef))?.assembly.settings
  }

  async assets(tenantRef: string): Promise<TenantAssetsAccess | undefined> {
    return (await this.opened(tenantRef))?.assembly.assets
  }

  private async opened(tenantRef: string): Promise<Entry | undefined> {
    if (!(await this.registered(tenantRef))) return undefined
    if ((await this.runtime(tenantRef)) === undefined) return undefined
    return this.entry(tenantRef)
  }

  private async closed(runtime: Extract<Opened, { close: unknown }>, until: number) {
    for (;;) {
      const result = await runtime.close()
      if (result.kind !== 'pending' || monotonicClock.now() + CLOSED_AGAIN_MS >= until)
        return result
      await monotonicClock.after(CLOSED_AGAIN_MS).promise
    }
  }

  private async drain(until: number): Promise<StopResult> {
    const line = [...this.entries.values()].values()
    const stands: string[] = []
    const work = async (): Promise<void> => {
      for (const pending of line) {
        const runtime = await (await pending)?.opening
        const result = runtime && 'close' in runtime ? await this.closed(runtime, until) : undefined
        if (result?.kind === 'pending') stands.push(result.phase)
      }
    }
    await Promise.all(Array.from({ length: CLOSED_AT_ONCE }, work))
    return stands.length === 0
      ? { kind: 'settled' }
      : {
          kind: 'incomplete',
          detail: `${stands.length} governance runtime(s) retain closing responsibility: ${[...new Set(stands)].join(', ')}`,
        }
  }

  async close(deadlineMonotonicMs: number): Promise<StopResult> {
    this.closing = true
    this.waitNoMore()
    this.stopping ??= this.drain(deadlineMonotonicMs)
      .catch((): StopResult => ({ kind: 'failed', detail: 'governance runtime shutdown failed' }))
      .finally(() => {
        this.stopping = undefined
      })
    const timer = monotonicClock.after(deadlineMonotonicMs - monotonicClock.now())
    try {
      return await Promise.race([
        this.stopping,
        timer.promise.then((): StopResult => ({
          kind: 'incomplete',
          detail: 'governance runtime shutdown deadline',
        })),
      ])
    } finally {
      timer.cancel()
    }
  }
}
