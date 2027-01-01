// 登记经 `this.ctx`（调用方的上下文）落在 `storage` 行的 fiber 上：不用箭头函数，
// 可变状态放在一个对象里，因为经调用方代理调用时 `this` 不是实例本身。
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { createCloseProtocol, LeaseId, type CloseProtocol } from '@omne-harness/assembly'
import type {
  CloseLeasePort,
  SqlMaterialCatalog,
  StorageCloseResult,
  StorageControl,
  StorageHost,
  StorageReadings,
  StorageSyncResult,
} from '@omne-harness/sql-contract'
import {
  StorageHostService,
  StorageSyncService,
  storageHostKey,
  storageSyncKey,
} from '@omne-harness/sql-contract/cordis'
import { S0_ASSEMBLY_LIFECYCLE_KEY } from '../row.ts'
import { workerCodeOfThisBuild } from '../rows/storage/worker-code.ts'
import { monotonicClock } from '../shutdown.ts'
import type { AssemblyLifecycle, EntryObjectModule, RowId, StopResult } from '../types.ts'

const STORAGE_ROW = 'storage' as RowId

function digestOfFile(moduleUrl: string): string | null {
  try {
    const url = new URL(moduleUrl)
    if (url.protocol !== 'file:') return null
    return createHash('sha256')
      .update(readFileSync(fileURLToPath(url)))
      .digest('hex')
  } catch {
    return null
  }
}

export function catalogProblems(catalog: SqlMaterialCatalog): string[] {
  const { workerCode } = catalog
  const items: readonly (readonly [material: string, moduleUrl: string, expected: string])[] = [
    ...(workerCode === undefined
      ? []
      : [['worker code', workerCode.moduleUrl, workerCode.digest] as const]),
    ...catalog.participants.map(
      item => [`participant ${item.participant}`, item.moduleUrl, item.codeDigest] as const,
    ),
    ...catalog.migrations.map(
      item => [`migration ${item.owner}/${item.id}`, item.moduleUrl, item.checksum] as const,
    ),
    ...catalog.readHandlers.map(
      item => [`handler ${item.handler}`, item.moduleUrl, item.codeDigest] as const,
    ),
  ]
  const problems: string[] = []
  for (const [material, moduleUrl, expected] of items) {
    const actual = digestOfFile(moduleUrl)
    if (actual === null) problems.push(`material_unreadable: ${material}`)
    else if (actual !== expected) problems.push(`material_digest_mismatch: ${material}`)
  }
  return problems
}

type AdapterState = {
  readonly controls: StorageControl[]
  /** The leases of the storage workers. Closing it stops admission; the workers release as they exit. */
  readonly leases: CloseProtocol
}

/** The leases are not waited for here: a control's close is what makes its workers exit and release. */
const NO_DRAIN_MS = 0
const neverDelays = { delay: () => new Promise<void>(() => {}) }

type CloseSummary = Readonly<{
  failed: number
  writer: number
  reader: number
  unconfirmed: number
  lateMs: number
}>

function summarize(results: readonly PromiseSettledResult<StorageCloseResult>[]): CloseSummary {
  let failed = 0
  let writer = 0
  let reader = 0
  let unconfirmed = 0
  let lateMs = 0
  for (const result of results) {
    if (result.status === 'rejected') {
      failed += 1
      continue
    }
    if (result.value.kind !== 'incomplete') continue
    lateMs = Math.max(lateMs, result.value.lateMs)
    if (result.value.residuals.length === 0) unconfirmed += 1
    for (const residual of result.value.residuals) {
      if (residual.workerRole === 'writer') writer += 1
      else reader += 1
    }
  }
  return { failed, writer, reader, unconfirmed, lateMs }
}

const TURNS_A_CONTROL_JUDGES_IN = 256
const TURNS_BEFORE_JUDGED = 2 * TURNS_A_CONTROL_JUDGES_IN

async function turnsTaken(): Promise<'deadline'> {
  for (let turn = 0; turn < TURNS_BEFORE_JUDGED; turn += 1)
    await new Promise<void>(resolve => void setImmediate(resolve))
  return 'deadline'
}

const judgedLate = (lateMs: number): string => `judged ${String(lateMs)} ms after the deadline`

async function closeAll(state: AdapterState, deadlineMonotonicMs: number): Promise<StopResult> {
  void state.leases.close()
  const pending = state.controls.map(control => control.close({ initiator: 'assembly' }))
  const closed = Promise.allSettled(pending)
  const timer = monotonicClock.after(deadlineMonotonicMs - monotonicClock.now())
  const first = await Promise.race([closed, timer.promise])
  timer.cancel()
  const lateMs = Math.max(0, Math.round(monotonicClock.now() - deadlineMonotonicMs))
  const results = first ?? (await Promise.race([closed, turnsTaken()]))
  if (results === 'deadline')
    return {
      kind: 'incomplete',
      detail: `deadline reached before ${String(pending.length)} storage control(s) closed; ${judgedLate(lateMs)}`,
    }
  const { failed, writer, reader, unconfirmed, lateMs: judgedLateMs } = summarize(results)
  if (failed > 0)
    return { kind: 'failed', detail: `${String(failed)} storage control(s) threw on close` }
  const residuals = writer + reader
  const left = [
    ...(residuals === 0
      ? []
      : [
          `${String(residuals)} residual storage worker(s): writer ${String(writer)}, reader ${String(reader)}`,
        ]),
    ...(unconfirmed === 0
      ? []
      : [
          `${String(unconfirmed)} storage control(s) with no residual worker did not confirm the last writes on disk`,
        ]),
  ]
  if (left.length === 0) return { kind: 'settled' }
  return { kind: 'incomplete', detail: [...left, judgedLate(judgedLateMs)].join('; ') }
}

type Counted = Readonly<Record<string, unknown>>

/** The lists of several providers as one: rows of the same names add up; what is not a number is kept as first seen. */
function summed<T extends Counted>(
  lists: readonly (readonly T[])[],
  names: readonly string[],
): T[] {
  const rows = new Map<string, Record<string, unknown>>()
  for (const row of lists.flat()) {
    const key = JSON.stringify(names.map(name => row[name]))
    const kept = rows.get(key)
    if (kept === undefined) rows.set(key, { ...row })
    else
      for (const [name, value] of Object.entries(row))
        if (typeof value === 'number') kept[name] = Number(kept[name]) + value
  }
  return [...rows.values()] as T[]
}

export class StorageHostAdapter extends StorageHostService {
  readonly materials: SqlMaterialCatalog
  readonly closeLeases: CloseLeasePort
  readonly attachControl: StorageHost['attachControl']
  private readonly state: AdapterState

  /** What the providers attached to this host counted so far. */
  readings(): StorageReadings {
    const all = this.state.controls.map(control => control.readings())
    const statements = summed(
      all.map(one => one.statements ?? []),
      ['domain', 'owner', 'sql'],
    )
    const writers = summed(
      all.map(one => one.writers ?? []),
      ['domain'],
    )
    const readers = summed(
      all.map(one => one.readers ?? []),
      ['domain'],
    )
    return {
      ...(statements.length === 0 ? {} : { statements }),
      ...(writers.length === 0 ? {} : { writers }),
      ...(readers.length === 0 ? {} : { readers }),
      reads: summed(
        all.map(one => one.reads),
        ['domain', 'handler'],
      ),
      commits: summed(
        all.map(one => one.commits),
        ['domain'],
      ),
      participants: summed(
        all.map(one => one.participants),
        ['domain', 'participant'],
      ),
      queries: summed(
        all.map(one => one.queries),
        ['domain'],
      ),
      syncs: summed(
        all.map(one => one.syncs),
        ['domain'],
      ),
    }
  }

  async sync(input?: Readonly<{ tenant?: string; domain?: string }>): Promise<StorageSyncResult> {
    const answers = await Promise.all(this.state.controls.map(control => control.sync(input)))
    return answers.find(answer => answer.kind === 'unknown') ?? { kind: 'synced' }
  }

  constructor(ctx: Context, materials: SqlMaterialCatalog) {
    super(ctx)
    this.materials = materials
    const leases = createCloseProtocol({
      steps: [],
      drainTimeoutMs: NO_DRAIN_MS,
      clock: neverDelays,
    })
    const state: AdapterState = { controls: [], leases }
    this.state = state
    this.closeLeases = {
      admit(name) {
        try {
          return leases.admit(name)
        } catch {
          throw new Error(`storage close lease refused: the assembly stopped admission (${name})`)
        }
      },
      release(handle) {
        if (handle instanceof LeaseId) leases.release(handle)
      },
    }
    this.attachControl = function attachControl(this: StorageHostAdapter, control: StorageControl) {
      state.controls.push(control)
      const lifecycle: AssemblyLifecycle = this.ctx.get(S0_ASSEMBLY_LIFECYCLE_KEY)
      try {
        lifecycle.register({
          phase: 'storage',
          row: STORAGE_ROW,
          stop: deadline => closeAll(state, deadline),
          assemblyReportSettled: () => {
            for (const saved of state.controls) saved.assemblyReportSettled()
          },
        })
      } catch (error) {
        control.close({ initiator: 'assembly' }).catch(() => {})
        throw error
      }
    }
  }
}

export type StorageHostOptions = Readonly<{
  catalog?: () => SqlMaterialCatalog | Promise<SqlMaterialCatalog>
}>

type Hosts = StorageHostAdapter[]
const HOSTS = Symbol('storage hosts of this assembly')
const noHosts = (): Hosts => []

const computedCatalog = async (): Promise<SqlMaterialCatalog> =>
  (await import('../rows/storage/production-catalog.ts')).productionStorageCatalog()

export function storageHostModule(options: StorageHostOptions = {}): EntryObjectModule {
  const build = options.catalog ?? computedCatalog
  return {
    name: storageHostKey,
    implementation: 'real',
    registersFor: [STORAGE_ROW],
    async install(scope, env) {
      const code = workerCodeOfThisBuild()
      if (code.kind === 'stale')
        scope
          .logger('storage')
          .warn(
            'the storage threads load their code file by file: %s changed after the build of harness-server',
            code.file,
          )
      const catalog = {
        ...(await build()),
        ...(code.kind === 'built' ? { workerCode: code.workerCode } : {}),
      }
      const problems = catalogProblems(catalog)
      if (problems.length > 0) throw new Error(`storage materials rejected: ${problems.join('; ')}`)
      env.once(HOSTS, noHosts).push(new StorageHostAdapter(scope, catalog))
    },
  }
}

export const storageHost: EntryObjectModule = storageHostModule()

class EntryStorageSync extends StorageSyncService {
  readonly sync: StorageSyncService['sync']

  constructor(ctx: Context, hosts: Hosts) {
    super(ctx)
    this.sync = async input => {
      const answers = await Promise.all(hosts.map(host => host.sync(input)))
      return answers.find(answer => answer.kind === 'unknown') ?? { kind: 'synced' }
    }
  }
}

export const storageSync: EntryObjectModule = {
  name: storageSyncKey,
  implementation: 'real',
  install(scope, env) {
    new EntryStorageSync(scope, env.once(HOSTS, noHosts))
  },
}
