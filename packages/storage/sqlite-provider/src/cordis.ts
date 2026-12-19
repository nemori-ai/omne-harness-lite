import { definePlugin, type StandardSchema } from '@omne-harness/kernel-basis/cordis'
import type { Context } from '@deepseek-ai/cordis'
import {
  type DomainPresence,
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
import { CARRIED_NOTICES } from './notices.ts'
import {
  createSqliteStorage,
  type CreateSqliteStorageResult,
  type WorkerSlots,
} from './provider.ts'
import { alonePeers, unitPeers, type UnitPeers } from './peers.ts'
import { connectStorage, serveStorage, type ServiceStorage } from './service.ts'
import { unitStorage } from './unit-storage.ts'
import { rmSync } from 'node:fs'

const UNITS = Symbol.for('@omne-harness/sqlite-provider/units')

/** What a storage of this provider answers about units, in whichever process it is assembled. */
export type Units = Readonly<{
  hold: HoldDomain
  holding: HeldEpoch
  stand: StandDomain
  position: ScopePosition
  present: DomainPresence
  /** Beside `holding`: the file the lock of a unit is on. */
  heldFile: HeldFile
  letGo: LetUnitGo
  leftBy: (owner: string) => Promise<readonly string[]>
  peers: UnitPeers
  workers: WorkerSlots
  /** What committed: this process's own commits carry `own`, the rest came from other processes. */
  notices: StorageNotices
}>

class SqliteStorageService extends StorageService {
  readonly database: SqlStorage['database']
  readonly registerCombination: SqlStorage['registerCombination']
  readonly commit: SqlStorage['commit']
  readonly query: SqlStorage['query']
  readonly read: SqlStorage['read']
  override readonly hold: HoldDomain
  override readonly holding: HeldEpoch
  override readonly position: ScopePosition
  readonly [CARRIED_NOTICES]: StorageNotices | undefined
  readonly [UNITS]: Units

  constructor(ctx: Context, storage: SqlStorage, units: Units) {
    super(ctx)
    this.hold = units.hold
    this.holding = units.holding
    this.position = units.position
    this.database = storage.database
    this.registerCombination = input => storage.registerCombination(input)
    this.commit = (input, options) => storage.commit(input, options)
    this.query = identity => storage.query(identity)
    this.read = (input, options) => storage.read(input, options)
    this[CARRIED_NOTICES] = units.notices
    this[UNITS] = units
  }
}

/** The units of a storage this provider made; the assembly's storage row is always one of them. */
export function unitsOf(storage: SqlStorage): Units {
  const units = (storage as { [UNITS]?: Units })[UNITS]
  if (units === undefined) throw new TypeError('this storage was not made by sqlite-provider')
  return units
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

function alone(created: Created): Units {
  const committed = (scope: StorageScope): CommitPosition => created.notices.positionOf(scope)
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
    heldFile: domain => created.owned.fileOf(domain.transactionDomain),
    letGo: () => () => undefined,
    leftBy: async () => [],
    peers: alonePeers(ALONE),
    workers: created.workers,
    notices: {
      subscribe: onNotice =>
        created.notices.subscribe(notice =>
          onNotice('domain' in notice ? { ...notice, own: true } : notice),
        ),
    },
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

/** A worker keeps the domains of one owner itself: `local` is the provider it opens them with, `holder`
 *  the name it holds them under, `unitPort` the socket each holder answers reads of its units on. */
export type StorageServiceConfig = Readonly<{
  socket: string
  holder: string
  local: SqliteStorageConfig
  unitPort: Readonly<{ prefix: string; suffix: string }>
  workerLimit?: number
}>

function serviceConfigIssues(
  given: Partial<Record<keyof StorageServiceConfig, unknown>>,
): string[] {
  const { socket, holder, local, unitPort, workerLimit } = given
  const named = (value: unknown): boolean => typeof value === 'string' && value !== ''
  const port = unitPort as { prefix?: unknown; suffix?: unknown } | undefined
  const rules: readonly (readonly [boolean, string])[] = [
    [named(socket), 'socket must name the storage service socket'],
    [named(holder), 'holder must name what this process holds domains as'],
    [
      typeof port?.prefix === 'string' && typeof port.suffix === 'string',
      'unitPort must name the prefix and suffix of the unit sockets',
    ],
    [
      workerLimit === undefined ||
        (Number.isSafeInteger(workerLimit) && (workerLimit as number) > 0),
      'workerLimit must be a whole number of Workers',
    ],
  ]
  const broken = rules.find(([holds]) => !holds)
  if (broken !== undefined) return [broken[1]]
  const judged = validateConfig(local)
  return judged.kind === 'invalid'
    ? judged.problems.map(problem => `local.${problem.field}: ${problem.rule}`)
    : []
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
            holder,
            local,
            unitPort,
            ...(workerLimit === undefined ? {} : { workerLimit }),
          },
        }
      },
    },
  },
  inject: [storageHostKey],
  apply: (ctx, config) => applyUnitHolder(ctx, config),
})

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
  port: StorageServiceConfig['unitPort'],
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

async function applyUnitHolder(ctx: Context, config: StorageServiceConfig): Promise<void> {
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
  const unit = await openUnitPort(config.unitPort, config.holder, service, created)
  const storage = unitStorage({
    local: { storage: created.storage, sync: created.control.sync, ...created.owned },
    service,
    peer: unit.readerOf,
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
    peers: unit.peers,
    notices: storage.notices,
  })
  const closeLinks = (): void => {
    unit.close()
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
