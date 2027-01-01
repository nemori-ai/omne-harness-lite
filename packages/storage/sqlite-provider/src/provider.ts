import type {
  CloseLeasePort,
  SqlMaterialCatalog,
  SqlStorage,
  StorageControl,
  StorageScope,
} from '@omne-harness/sql-contract'
import { ReportLatch, createControl } from './close.ts'
import { createCommit } from './commit.ts'
import { validateConfig } from './config.ts'
import { createCore, type Core } from './core.ts'
import { Domains } from './domains.ts'
import { syncLog, type SyncLog } from './durability.ts'
import { checkMaterials } from './materials.ts'
import { attachNotices, Notices, storageGeneration } from './notices.ts'
import { createQuery } from './query.ts'
import { createRead } from './read.ts'
import { createRegister } from './register.ts'

export type SqliteStorageInput = Readonly<{
  config: unknown
  materials: SqlMaterialCatalog
  closeLeases: CloseLeasePort
  syncLog?: SyncLog
}>

/** The domains of one owner in a provider that opens them under the exclusive lock. */
export type OwnerDomains = Readonly<{
  /** Told when the writer of a domain was idle for its time, instead of it leaving by itself. */
  idle(listener: (domain: string, scope: StorageScope) => void): void
  /** The writer of an idle domain leaves, as one that was idle for its time: false when it is in use again. */
  rest(domain: string): Promise<boolean>
  locked(domain: string): boolean
  open(domain: string): Promise<Readonly<{ kind: string; diagnostic?: string }>>
  release(domain: string): Promise<boolean>
  opens(domain: string): number
  fileOf(domain: string): Readonly<{ dev: number; ino: number }> | undefined
  presence(domain: string): Promise<'present' | 'missing' | 'unknown'>
}>

/** The Worker slots of one provider: what it uses, and what it may use. A new limit is answered once every Worker that could leave for it has left. */
export type WorkerSlots = Readonly<{
  state(): Readonly<{ limit: number; used: number; waiting: number }>
  limit(most: number): Promise<void>
}>

export type CreateSqliteStorageResult =
  | Readonly<{
      kind: 'created'
      storage: SqlStorage
      control: StorageControl
      owned: OwnerDomains
      workers: WorkerSlots
      notices: Notices
    }>
  | Readonly<{
      kind: 'rejected'
      reason: 'config_invalid' | 'material_invalid' | 'declared_combination_invalid'
      problems: readonly string[]
    }>

function oversizedHandlers(catalog: SqlMaterialCatalog, maxReadResultBytes: number): string[] {
  return catalog.readHandlers
    .filter(handler => handler.maxOutputBytes > maxReadResultBytes)
    .map(
      handler =>
        `readHandlers ${handler.handler}: maxOutputBytes ${String(handler.maxOutputBytes)} exceeds maxReadResultBytes ${String(maxReadResultBytes)}`,
    )
}

export async function createSqliteStorage(
  input: SqliteStorageInput,
): Promise<CreateSqliteStorageResult> {
  const judged = validateConfig(input.config)
  if (judged.kind === 'invalid')
    return {
      kind: 'rejected',
      reason: 'config_invalid',
      problems: judged.problems.map(problem => `${problem.field}: ${problem.rule}`),
    }
  const checked = await checkMaterials(input.materials)
  if (checked.materialProblems.length > 0)
    return { kind: 'rejected', reason: 'material_invalid', problems: checked.materialProblems }
  const oversized = oversizedHandlers(input.materials, judged.config.maxReadResultBytes)
  if (oversized.length > 0)
    return { kind: 'rejected', reason: 'material_invalid', problems: oversized }
  if (checked.declaredProblems.length > 0)
    return {
      kind: 'rejected',
      reason: 'declared_combination_invalid',
      problems: checked.declaredProblems,
    }
  const latch = new ReportLatch()
  const core: Core = createCore(
    judged.config,
    input.materials,
    (lifecycle, durability) =>
      new Domains(judged.config, input.materials, input.closeLeases, lifecycle, {
        latch,
        durability,
        readGate: {
          pause: domain => core.readers.pauseDispatch(domain),
          resume: domain => core.readers.resumeDispatch(domain),
        },
        readers: {
          count: () => core.readers.count(),
          readsPending: domain => core.readers.readsPending(domain),
          retireIdle: () => core.readers.retireIdle(),
          slotFreed: () => core.readers.slotFreed(),
        },
        statements: (domain, deltas) => core.readings.statements(domain, deltas),
        settled: (domain, set) => core.readings.settled(domain, set.participants, set.operations),
      }),
    input.syncLog ?? syncLog,
  )
  const notices = new Notices(storageGeneration())
  const storage: SqlStorage = {
    database: Object.freeze({}),
    registerCombination: createRegister(core),
    commit: createCommit(core, notices),
    query: createQuery(core),
    read: createRead(core),
  }
  attachNotices(storage, notices)
  const owned: OwnerDomains = {
    locked: domain => core.domains.exclusive(domain) && core.domains.peekReady(domain) !== null,
    open: async domain => {
      const outcome = await core.domains.ensure(domain, null)
      return 'diagnostic' in outcome
        ? { kind: outcome.kind, diagnostic: outcome.diagnostic }
        : { kind: outcome.kind }
    },
    release: domain => core.domains.release(domain),
    idle: listener => core.domains.onIdle(listener),
    rest: async domain => {
      await core.domains.settleWriteSet(domain)
      return core.domains.release(domain, 'idled')
    },
    presence: domain => core.domains.presenceOf(domain),
    opens: domain => core.domains.opens(domain),
    fileOf: domain =>
      core.domains.exclusive(domain) ? core.domains.peekReady(domain)?.file : undefined,
  }
  return {
    kind: 'created',
    storage,
    owned,
    notices,
    workers: {
      state: () => core.domains.workerState(),
      limit: most => core.domains.limitWorkers(most),
    },
    control: createControl({
      config: core.config,
      lifecycle: core.lifecycle,
      admission: core.admission,
      domains: core.domains,
      durability: core.durability,
      inFlight: core.inFlight,
      readers: core.readers,
      latch,
      readings: core.readings,
    }),
  }
}
