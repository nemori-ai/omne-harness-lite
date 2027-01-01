import type {
  SqlIdentity,
  StorageCloseResult,
  StorageControl,
  StorageResidual,
  StorageScope,
  StorageReadings,
} from '@omne-harness/sql-contract'
import type { SqliteStorageConfig } from './config.ts'
import type { Domains, Lifecycle } from './domains.ts'
import type { Durability } from './durability.ts'
import type { ReaderPool } from './reader-pool.ts'

export class ReportLatch {
  private engaged = false
  private settled = false
  private readonly held: (() => void)[] = []

  engage(): void {
    if (!this.settled) this.engaged = true
  }

  release(release: () => void): void {
    if (this.engaged && !this.settled) this.held.push(release)
    else release()
  }

  settle(): void {
    this.settled = true
    for (const release of this.held.splice(0)) release()
  }
}

export type InFlightOp = Readonly<{
  domain: string
  identity: SqlIdentity | null
  expire(): void
}>

export class InFlight {
  private readonly ops = new Set<InFlightOp>()

  add(op: InFlightOp): () => void {
    this.ops.add(op)
    return () => void this.ops.delete(op)
  }

  expireAll(): void {
    for (const op of Array.from(this.ops)) op.expire()
  }

  identitiesOf(domain: string): readonly SqlIdentity[] {
    return [...this.ops].flatMap(op =>
      op.domain === domain && op.identity !== null ? [op.identity] : [],
    )
  }
}

export type CloseDeps = Readonly<{
  config: SqliteStorageConfig
  lifecycle: Lifecycle
  admission: Readonly<{ close(): void }>
  domains: Domains
  durability: Durability
  inFlight: InFlight
  readers: ReaderPool
  latch: ReportLatch
  readings: Readonly<{ snapshot(): Omit<StorageReadings, 'syncs' | 'writers' | 'readers'> }>
}>

const sleep = (ms: number, signal: AbortSignal): Promise<'deadline'> =>
  new Promise(resolve => {
    const timer = setTimeout(() => resolve('deadline'), ms)
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  })

/** After a stall the deadline's timer runs ahead of the exits that came meanwhile. In 30 stalls of 600 ms the last exit
 *  and sync took 2 to 81 turns; 256 idle turns take about 10 ms, so a Worker that still runs is not waited for. */
const TURNS_BEFORE_JUDGED = 256

async function turnsTaken(): Promise<'deadline'> {
  for (let turn = 0; turn < TURNS_BEFORE_JUDGED; turn += 1)
    await new Promise<void>(resolve => void setImmediate(resolve))
  return 'deadline'
}

const monotonicNow = (): number =>
  /* wall-clock: operation-timing -- The close deadline is a monotonic duration from the first close call (SPEC 13.1). */ performance.now()

export function createControl(deps: CloseDeps): StorageControl {
  let drain: Promise<void> | null = null
  let unsynced: string | null = null
  let deadlineAt = 0

  const start = (): Promise<void> => {
    if (drain === null) {
      deadlineAt = monotonicNow() + deps.config.closeDeadlineMs
      deps.lifecycle.closing = true
      deps.admission.close()
      drain = Promise.all([deps.domains.closeAll(), deps.readers.closeAll()])
        .then(() => deps.durability.sync())
        .then(synced => {
          if (synced.kind === 'unknown') unsynced = synced.diagnostic
        })
    }
    return drain
  }

  const residuals = (): readonly StorageResidual[] => [
    ...deps.domains.residualWorkers().map((worker): StorageResidual => ({
      domain: { scope: worker.scope satisfies StorageScope, transactionDomain: worker.domain },
      workerRole: 'writer',
      workerGeneration: worker.leaseName.split('/').pop() ?? '',
      leaseName: worker.leaseName,
      inFlight: deps.inFlight.identitiesOf(worker.domain),
    })),
    ...deps.readers.liveReaders().map((reader): StorageResidual => ({
      domain: { scope: reader.scope, transactionDomain: reader.domain },
      workerRole: 'reader',
      workerGeneration: String(reader.workerGeneration),
      leaseName: reader.leaseName,
      inFlight: [],
    })),
  ]

  return {
    async close(input): Promise<StorageCloseResult> {
      const closed = start().then(() => 'closed' as const)
      const stop = new AbortController()
      const calledAt = monotonicNow()
      const dueAt = Math.max(calledAt, deadlineAt)
      const first = await Promise.race([closed, sleep(dueAt - calledAt, stop.signal)])
      stop.abort()
      const lateMs = Math.max(0, Math.round(monotonicNow() - dueAt))
      const judged = first === 'closed' ? first : await Promise.race([closed, turnsTaken()])
      if (unsynced !== null) throw new Error(`storage closed with writes not on disk: ${unsynced}`)
      if (judged === 'closed') return { kind: 'closed' }
      deps.inFlight.expireAll()
      const left = residuals()
      if (input.initiator === 'assembly') deps.latch.engage()
      return { kind: 'incomplete', residuals: left, lateMs }
    },
    assemblyReportSettled(): void {
      deps.latch.settle()
    },
    readings: () => ({
      ...deps.readings.snapshot(),
      syncs: deps.durability.counts(),
      writers: deps.domains.writerCounts(),
      readers: deps.readers.readerCounts(),
    }),
    sync: input => deps.durability.sync(input?.tenant, input?.domain),
  }
}
