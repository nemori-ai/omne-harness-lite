import { open } from 'node:fs/promises'
import type { StorageScope, StorageSyncCount, StorageSyncResult } from '@omne-harness/sql-contract'

export type SyncLog = (databaseFile: string) => Promise<void>

type OpenedLog = Readonly<{ datasync(): Promise<void>; close(): Promise<void> }>

export const syncLogWith =
  (openLog: (path: string) => Promise<OpenedLog>): SyncLog =>
  async databaseFile => {
    let log
    try {
      log = await openLog(`${databaseFile}-wal`)
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === 'ENOENT') return
      throw error
    }
    try {
      await log.datasync()
    } finally {
      await log.close()
    }
  }

export const syncLog: SyncLog = syncLogWith(path => open(path, 'r+'))

type Ledger = {
  readonly domain: string
  scope: StorageScope | null
  sent: number
  synced: number
  readonly unanswered: Map<number, Promise<void>>
  flight: Promise<void> | null
  broken: string | null
  flights: number
  failures: number
}

export type DurabilityDeps = Readonly<{
  fileOf(domain: string): string
  syncLog: SyncLog
  answerWaitMs: number
  quarantine(domain: string, diagnostic: string): void
  /** Commits the write set of the domain; answers the diagnostic when the set was lost. */
  settle(domain: string): Promise<string | null>
}>

const SYNC_FAILED = 'sync_failed'
const ANSWER_WAIT_EXPIRED = 'sync_wait_expired'

function within(work: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), ms)
    void work.then(() => {
      clearTimeout(timer)
      resolve(true)
    })
  })
}

const outside = (ledger: Ledger, tenant: string | undefined): boolean =>
  ledger.scope?.kind === 'system' ||
  (tenant !== undefined && ledger.scope?.kind === 'tenant' && ledger.scope.tenant !== tenant)

/** Which writes of each domain took effect and which of them a sync of the log covered. */
export class Durability {
  readonly #ledgers = new Map<string, Ledger>()
  readonly #deps: DurabilityDeps

  constructor(deps: DurabilityDeps) {
    this.#deps = deps
  }

  #ledgerOf(domain: string): Ledger {
    const found = this.#ledgers.get(domain)
    if (found !== undefined) return found
    const made: Ledger = {
      domain,
      scope: null,
      sent: 0,
      synced: 0,
      unanswered: new Map(),
      flight: null,
      broken: null,
      flights: 0,
      failures: 0,
    }
    this.#ledgers.set(domain, made)
    return made
  }

  scoped(domain: string, scope: StorageScope): void {
    this.#ledgerOf(domain).scope = scope
  }

  brokenOf(domain: string): string | null {
    return this.#ledgers.get(domain)?.broken ?? null
  }

  /** The first domain whose answered writes are gone: what a system domain keeps may rest on none of them. */
  anyBroken(): string | null {
    for (const ledger of this.#ledgers.values()) if (ledger.broken !== null) return ledger.broken
    return null
  }

  /** Writes of the domain that were answered are gone: it never answers synced again. */
  broke(domain: string, diagnostic: string): void {
    const ledger = this.#ledgerOf(domain)
    if (ledger.broken !== null) return
    ledger.broken = diagnostic
    ledger.failures += 1
  }

  /** A request that may write went to the writer of the domain; it counts from now, whatever its answer. */
  sent(domain: string, answered: Promise<unknown>): void {
    const ledger = this.#ledgerOf(domain)
    ledger.sent += 1
    const order = ledger.sent
    const forget = (): void => void ledger.unanswered.delete(order)
    ledger.unanswered.set(order, answered.then(forget, forget))
  }

  async sync(tenant?: string, domain?: string): Promise<StorageSyncResult> {
    const outcomes = await Promise.all(
      [...this.#ledgers.values()].map(ledger =>
        domain === undefined || ledger.domain === domain
          ? this.#cover(ledger, tenant)
          : Promise.resolve(null),
      ),
    )
    const diagnostic = outcomes.find(outcome => outcome !== null)
    return diagnostic === undefined ? { kind: 'synced' } : { kind: 'unknown', diagnostic }
  }

  async #cover(ledger: Ledger, tenant: string | undefined): Promise<string | null> {
    if (outside(ledger, tenant)) return null
    const upTo = ledger.sent
    if (ledger.synced >= upTo) return null
    if (!(await this.#answered(ledger))) return ANSWER_WAIT_EXPIRED
    return outside(ledger, tenant) ? null : this.#syncedTo(ledger, upTo)
  }

  #answered(ledger: Ledger): Promise<boolean> {
    return within(Promise.all(ledger.unanswered.values()), this.#deps.answerWaitMs)
  }

  async #syncedTo(ledger: Ledger, upTo: number): Promise<string | null> {
    for (;;) {
      if (ledger.broken !== null) return ledger.broken
      if (ledger.synced >= upTo) return null
      ledger.flight ??= this.#fly(ledger)
      await ledger.flight
    }
  }

  async #fly(ledger: Ledger): Promise<void> {
    const firstUnanswered = ledger.unanswered.keys().next()
    const covers = firstUnanswered.done === true ? ledger.sent : firstUnanswered.value - 1
    try {
      const lost = await this.#deps.settle(ledger.domain)
      if (lost !== null || ledger.broken !== null) {
        this.broke(ledger.domain, lost ?? SYNC_FAILED)
        return
      }
      await this.#deps.syncLog(this.#deps.fileOf(ledger.domain))
      ledger.synced = Math.max(ledger.synced, covers)
      ledger.flights += 1
    } catch {
      ledger.broken = SYNC_FAILED
      ledger.failures += 1
      this.#deps.quarantine(ledger.domain, SYNC_FAILED)
    } finally {
      ledger.flight = null
    }
  }

  counts(): StorageSyncCount[] {
    return [...this.#ledgers.values()]
      .filter(ledger => ledger.flights + ledger.failures > 0)
      .sort((a, b) => (a.domain < b.domain ? -1 : 1))
      .map(ledger => ({ domain: ledger.domain, synced: ledger.flights, failed: ledger.failures }))
  }
}
