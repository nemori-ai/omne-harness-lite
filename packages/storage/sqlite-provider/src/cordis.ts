import { definePlugin, type StandardSchema } from '@omne-harness/kernel-basis/cordis'
import type { Context } from '@deepseek-ai/cordis'
import {
  isOwnerDomain,
  type HeldEpoch,
  type HeldFile,
  type HoldDomain,
  type SqlStorage,
  type StorageNotices,
} from '@omne-harness/sql-contract'
import { StorageService, storageHostKey } from '@omne-harness/sql-contract/cordis'
import { validateConfig, type SqliteStorageConfig } from './config.ts'
import { leaseKeyOf } from './leases.ts'
import { CARRIED_NOTICES, noticesOf } from './notices.ts'
import { createSqliteStorage } from './provider.ts'
import { connectStorage, serveStorage, type ServiceStorage } from './service.ts'
import { unitStorage } from './unit-storage.ts'
import { rmSync } from 'node:fs'

class SqliteStorageService extends StorageService {
  readonly database: SqlStorage['database']
  readonly registerCombination: SqlStorage['registerCombination']
  readonly commit: SqlStorage['commit']
  readonly query: SqlStorage['query']
  readonly read: SqlStorage['read']
  override readonly hold: HoldDomain | undefined = undefined
  override readonly holding: HeldEpoch | undefined = undefined
  /** Beside `holding`: the file the lock of a unit is on, for a process that keeps its units itself. */
  readonly heldFile?: HeldFile
  readonly [CARRIED_NOTICES]: StorageNotices | undefined

  constructor(
    ctx: Context,
    storage: SqlStorage,
    hold?: HoldDomain,
    holding?: HeldEpoch,
    heldFile?: HeldFile,
  ) {
    super(ctx)
    if (hold !== undefined) this.hold = hold
    if (holding !== undefined) this.holding = holding
    if (heldFile !== undefined) this.heldFile = heldFile
    this.database = storage.database
    this.registerCombination = input => storage.registerCombination(input)
    this.commit = (input, options) => storage.commit(input, options)
    this.query = identity => storage.query(identity)
    this.read = (input, options) => storage.read(input, options)
    this[CARRIED_NOTICES] = noticesOf(storage)
  }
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
    new SqliteStorageService(ctx, created.storage)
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
}>

function serviceConfigIssues(
  given: Partial<Record<keyof StorageServiceConfig, unknown>>,
): string[] {
  const { socket, holder, local } = given
  if (typeof socket !== 'string' || socket === '')
    return ['socket must name the storage service socket']
  if (holder !== undefined && (typeof holder !== 'string' || holder === ''))
    return ['holder must name what this process holds domains as']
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
        const { socket, holder, local, unitPort } = given as StorageServiceConfig
        return {
          value: {
            socket,
            ...(holder === undefined ? {} : { holder }),
            ...(local === undefined ? {} : { local }),
            ...(unitPort === undefined ? {} : { unitPort }),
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
    new SqliteStorageService(
      ctx,
      storage,
      holder === undefined
        ? undefined
        : domain => storage.hold(leaseKeyOf(domain.scope, domain.transactionDomain)),
      holder === undefined
        ? undefined
        : domain => storage.holding(leaseKeyOf(domain.scope, domain.transactionDomain)),
    )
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

function peersOf(port: NonNullable<StorageServiceConfig['unitPort']>, own: string) {
  const links = new Map<string, Promise<ServiceStorage>>()
  const linked = (owner: string): Promise<ServiceStorage> => {
    const known = links.get(owner)
    if (known !== undefined) return known
    const dialed = connectStorage(`${port.prefix}${owner}${port.suffix}`)
    links.set(owner, dialed)
    void dialed.catch(() => links.delete(owner))
    return dialed
  }
  return {
    of: (owner: string): Pick<SqlStorage, 'read'> | undefined =>
      owner === own
        ? undefined
        : {
            read: (request, options) =>
              linked(owner)
                .then(holder => holder.read(request, options))
                .catch(() => ({
                  kind: 'unavailable' as const,
                  requestKey: request.requestKey,
                  reason: 'domain_unavailable' as const,
                  diagnostic: 'unit_holder_unreachable',
                })),
          },
    close: (): void => {
      for (const link of links.values()) void link.then(holder => holder.close()).catch(() => {})
    },
  }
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
  const service = await connectStorage(config.socket, {
    holder: { owner: config.holder, claims: () => false },
  })
  const peers = config.unitPort === undefined ? undefined : peersOf(config.unitPort, config.holder)
  const storage = unitStorage({
    local: { storage: created.storage, sync: created.control.sync, ...created.owned },
    service,
    ...(peers === undefined ? {} : { peer: peers.of }),
  })
  const port =
    config.unitPort === undefined
      ? undefined
      : await serveStorage({
          socket: `${config.unitPort.prefix}${config.holder}${config.unitPort.suffix}`,
          storage: heldReads(created.storage, created.owned.locked),
          unlink: path => rmSync(path, { force: true }),
        })
  new SqliteStorageService(ctx, storage, storage.holdDomain, storage.heldDomain, storage.heldFile)
  const closeLinks = (): void => {
    peers?.close()
    void port?.close()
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
