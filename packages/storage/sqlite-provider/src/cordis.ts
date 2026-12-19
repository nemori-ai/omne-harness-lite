import { definePlugin, type StandardSchema } from '@omne-harness/kernel-basis/cordis'
import type { Context } from '@deepseek-ai/cordis'
import {
  isOwnerDomain,
  type DomainPresence,
  type DomainRef,
  type HeldEpoch,
  type HeldFile,
  type HoldDomain,
  type CommitPosition,
  type ScopePosition,
  type SqlStorage,
  type StorageScope,
  type StandDomain,
  type StorageNotices,
  type LetUnitGo,
} from '@omne-harness/sql-contract'
import { StorageService, storageHostKey } from '@omne-harness/sql-contract/cordis'
import { validateConfig, type SqliteStorageConfig } from './config.ts'
import { leaseKeyOf } from './leases.ts'
import { CARRIED_NOTICES, noticesOf, type ScopePositions } from './notices.ts'
import {
  createSqliteStorage,
  type CreateSqliteStorageResult,
  type OwnerDomains,
  type WorkerSlots,
} from './provider.ts'
import { alonePeers, unitPeers, type UnitPeers } from './peers.ts'
import { connectStorage, serveStorage, type ServiceStorage } from './service.ts'
import { unitStorage } from './unit-storage.ts'
import { rmSync } from 'node:fs'

const UNIT_PEERS = Symbol.for('@omne-harness/sqlite-provider/unit-peers')
const WORKER_SLOTS = Symbol.for('@omne-harness/sqlite-provider/worker-slots')

type Holding = Readonly<{
  hold?: HoldDomain
  holding?: HeldEpoch
  stand?: StandDomain
  position?: ScopePosition
  present?: DomainPresence
  heldFile?: HeldFile
  peers?: UnitPeers
  workers?: WorkerSlots
  letGo?: LetUnitGo
  leftBy?: (owner: string) => Promise<readonly string[]>
}>

class SqliteStorageService extends StorageService {
  readonly database: SqlStorage['database']
  readonly registerCombination: SqlStorage['registerCombination']
  readonly commit: SqlStorage['commit']
  readonly query: SqlStorage['query']
  readonly read: SqlStorage['read']
  override readonly hold: HoldDomain | undefined = undefined
  override readonly holding: HeldEpoch | undefined = undefined
  readonly stand?: StandDomain
  override readonly position: ScopePosition | undefined = undefined
  readonly present?: DomainPresence
  /** Beside `holding`: the file the lock of a unit is on, for a process that keeps its units itself. */
  readonly heldFile?: HeldFile
  readonly letGo?: LetUnitGo
  readonly leftBy?: (owner: string) => Promise<readonly string[]>
  readonly [CARRIED_NOTICES]: StorageNotices | undefined
  readonly [UNIT_PEERS]: UnitPeers | undefined
  readonly [WORKER_SLOTS]: WorkerSlots | undefined

  constructor(ctx: Context, storage: SqlStorage, held: Holding = {}) {
    super(ctx)
    const { hold, holding, stand, position, present, heldFile, peers, workers, letGo, leftBy } =
      held
    if (hold !== undefined) this.hold = hold
    if (position !== undefined) this.position = position
    if (present !== undefined) this.present = present
    if (holding !== undefined) this.holding = holding
    if (stand !== undefined) this.stand = stand
    if (heldFile !== undefined) this.heldFile = heldFile
    if (letGo !== undefined) this.letGo = letGo
    if (leftBy !== undefined) this.leftBy = leftBy
    this.database = storage.database
    this.registerCombination = input => storage.registerCombination(input)
    this.commit = (input, options) => storage.commit(input, options)
    this.query = identity => storage.query(identity)
    this.read = (input, options) => storage.read(input, options)
    this[CARRIED_NOTICES] = noticesOf(storage)
    this[UNIT_PEERS] = peers
    this[WORKER_SLOTS] = workers
  }
}

export function unitPeersOf(storage: unknown): UnitPeers | undefined {
  if (typeof storage !== 'object' || storage === null) return undefined
  return (storage as { [UNIT_PEERS]?: UnitPeers })[UNIT_PEERS]
}

export function workerSlotsOf(storage: unknown): WorkerSlots | undefined {
  if (typeof storage !== 'object' || storage === null) return undefined
  return (storage as { [WORKER_SLOTS]?: WorkerSlots })[WORKER_SLOTS]
}

const configSchema: StandardSchema<SqliteStorageConfig> = {
  '~standard': {
    version: 1,
    vendor: 'omne-harness-sqlite-provider',
    validate(value: unknown) {
      const judged = validateConfig(value)
      if (judged.kind === 'valid') return { value: judged.config }
      return {
        issues: judged.problems.map(problem => ({ message: `${problem.field}: ${problem.rule}` })),
      }
    },
  },
}

/** The provider as the one process there is: it holds every unit at the first epoch, and no other process commits. */
export const ALONE = 'alone'

function alone(
  created: Readonly<{ owned: OwnerDomains; workers: WorkerSlots; positions: ScopePositions }>,
): Holding {
  const committed = (scope: StorageScope): CommitPosition => created.positions.positionOf(scope)
  return {
    hold: async () => ({ kind: 'opened', epoch: 1 }),
    holding: () => 1,
    stand: async domain => ({
      kind: 'opened',
      epoch: 1,
      committed: committed(domain.scope),
      lastByOthers: 0,
    }),
    position: async scope => ({ kind: 'at', position: committed(scope) }),
    present: domain => created.owned.presence(domain.transactionDomain),
    peers: alonePeers(ALONE),
    workers: created.workers,
  }
}

export const SqliteStoragePlugin = definePlugin({
  name: 'sqlite-storage',
  Config: configSchema,
  inject: [storageHostKey],
  async apply(ctx, config) {
    const host = ctx.storageHost
    const created = await createSqliteStorage({
      config,
      materials: host.materials,
      closeLeases: host.closeLeases,
    })
    if (created.kind === 'rejected')
      throw new Error(`sqlite storage rejected (${created.reason}): ${created.problems.join('; ')}`)
    new SqliteStorageService(ctx, created.storage, alone(created))
    host.attachControl(created.control)
    ctx.effect(() => () => created.control.close({ initiator: 'disposal' }))
  },
})

/** A worker that holds units keeps the domains of one owner itself: `local` is the provider it opens them
 *  with, `unitPort` names the socket each holder answers reads of its units on. */
export type StorageServiceConfig = Readonly<{
  socket: string
  holder?: string
  local?: SqliteStorageConfig
  unitPort?: Readonly<{ prefix: string; suffix: string }>
  workerLimit?: number
}>

function workerLimitFits(workerLimit: unknown, local: unknown): boolean {
  if (workerLimit === undefined) return true
  return Number.isSafeInteger(workerLimit) && (workerLimit as number) > 0 && local !== undefined
}

function serviceConfigIssues(
  given: Partial<Record<keyof StorageServiceConfig, unknown>>,
): string[] {
  const { socket, holder, local, workerLimit } = given
  const named = (value: unknown): boolean => typeof value === 'string' && value !== ''
  const rules: readonly (readonly [boolean, string])[] = [
    [named(socket), 'socket must name the storage service socket'],
    [holder === undefined || named(holder), 'holder must name what this process holds domains as'],
    [
      workerLimitFits(workerLimit, local),
      'workerLimit must be a whole number of Workers, with the storage this process keeps',
    ],
  ]
  const broken = rules.find(([holds]) => !holds)
  if (broken !== undefined) return [broken[1]]
  if (local === undefined) return []
  const judged = validateConfig(local)
  if (judged.kind === 'invalid')
    return judged.problems.map(problem => `local.${problem.field}: ${problem.rule}`)
  return holder === undefined ? ['local needs the holder name'] : []
}

/** The storage a worker assembles: the same operations, answered by the storage service of its assembly. */
export const SqliteStorageServicePlugin = definePlugin({
  name: 'sqlite-storage-service',
  Config: {
    '~standard': {
      version: 1,
      vendor: 'omne-harness-sqlite-provider',
      validate(value: unknown) {
        const given = (value ?? {}) as Partial<Record<keyof StorageServiceConfig, unknown>>
        const issues = serviceConfigIssues(given)
        if (issues.length > 0) return { issues: issues.map(message => ({ message })) }
        const { socket, holder, local, unitPort, workerLimit } = given as StorageServiceConfig
        return {
          value: {
            socket,
            ...(holder === undefined ? {} : { holder }),
            ...(local === undefined ? {} : { local }),
            ...(unitPort === undefined ? {} : { unitPort }),
            ...(workerLimit === undefined ? {} : { workerLimit }),
          },
        }
      },
    },
  },
  inject: [storageHostKey],
  async apply(ctx, config) {
    const { holder } = config
    if (config.local !== undefined && holder !== undefined)
      return applyUnitHolder(ctx, { ...config, holder, local: config.local })
    const storage = await connectStorage(
      config.socket,
      holder === undefined
        ? {}
        : { holder: { owner: holder, claims: domain => isOwnerDomain(domain.transactionDomain) } },
    )
    const key = (domain: DomainRef): string => leaseKeyOf(domain.scope, domain.transactionDomain)
    const held: Holding =
      holder === undefined
        ? { position: storage.position }
        : {
            position: storage.position,
            hold: domain => storage.hold(key(domain)),
            holding: domain => storage.holding(key(domain)),
            stand: storage.stand,
          }
    new SqliteStorageService(ctx, storage, held)
    // The gate an effect passes before it leaves this process asks the storage host of this process:
    // the host has to reach the service, which alone can put on disk what took effect.
    ctx.storageHost.attachControl({
      close: () => {
        storage.close()
        return Promise.resolve({ kind: 'closed' })
      },
      assemblyReportSettled: () => undefined,
      readings: () => ({ reads: [], commits: [], participants: [], queries: [], syncs: [] }),
      sync: scope => storage.sync(scope),
    })
    ctx.effect(() => () => storage.close())
  },
})

type UnitHolderConfig = StorageServiceConfig &
  Readonly<{ holder: string; local: SqliteStorageConfig }>

const NOT_HELD = 'unit_not_held'

function heldReads(local: SqlStorage, locked: (domain: string) => boolean): SqlStorage {
  const refuse = (): never => {
    throw new Error('the unit port answers reads only')
  }
  return {
    database: Object.freeze({}),
    registerCombination: refuse,
    commit: refuse,
    query: refuse,
    read: (request, options) =>
      locked(request.domain.transactionDomain)
        ? local.read(request, options)
        : Promise.resolve({
            kind: 'unavailable',
            requestKey: request.requestKey,
            reason: 'domain_unavailable',
            diagnostic: NOT_HELD,
          }),
  }
}

type Created = Extract<CreateSqliteStorageResult, { kind: 'created' }>

async function openUnitPort(
  port: NonNullable<UnitHolderConfig['unitPort']>,
  holder: string,
  service: ServiceStorage,
  created: Created,
) {
  const made = unitPeers(port, holder, domain => service.ownerOf(domain), service)
  const served = await serveStorage({
    socket: `${port.prefix}${holder}${port.suffix}`,
    storage: heldReads(created.storage, created.owned.locked),
    asks: made.asks,
    unlink: path => rmSync(path, { force: true }),
  })
  const close = (): void => {
    made.close()
    void served.close()
  }
  return { peers: made.peers, readerOf: made.readerOf, close }
}

async function applyUnitHolder(ctx: Context, config: UnitHolderConfig): Promise<void> {
  const host = ctx.storageHost
  const created = await createSqliteStorage({
    config: { ...config.local, exclusiveOwnerDomains: true },
    materials: host.materials,
    closeLeases: host.closeLeases,
  })
  if (created.kind === 'rejected')
    throw new Error(`sqlite storage rejected (${created.reason}): ${created.problems.join('; ')}`)
  if (config.workerLimit !== undefined) await created.workers.limit(config.workerLimit)
  const service = await connectStorage(config.socket, {
    holder: { owner: config.holder, claims: () => false },
  })
  const unit =
    config.unitPort === undefined
      ? undefined
      : await openUnitPort(config.unitPort, config.holder, service, created)
  const storage = unitStorage({
    local: { storage: created.storage, sync: created.control.sync, ...created.owned },
    service,
    ...(unit === undefined ? {} : { peer: unit.readerOf }),
  })
  new SqliteStorageService(ctx, storage, {
    hold: storage.holdDomain,
    holding: storage.heldDomain,
    stand: storage.stand,
    position: storage.position,
    present: storage.present,
    heldFile: storage.heldFile,
    letGo: storage.letGo,
    leftBy: storage.leftBy,
    workers: created.workers,
    ...(unit === undefined ? {} : { peers: unit.peers }),
  })
  const closeLinks = (): void => {
    unit?.close()
    storage.close()
  }
  host.attachControl({
    close: input => {
      closeLinks()
      return created.control.close(input)
    },
    assemblyReportSettled: () => created.control.assemblyReportSettled(),
    readings: () => created.control.readings(),
    sync: scope => storage.sync(scope),
  })
  ctx.effect(() => () => {
    closeLinks()
    return created.control.close({ initiator: 'disposal' })
  })
}
