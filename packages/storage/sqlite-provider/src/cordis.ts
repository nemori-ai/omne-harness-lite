import { definePlugin, type StandardSchema } from '@omne-harness/kernel-basis/cordis'
import type { Context } from '@deepseek-ai/cordis'
import {
  isOwnerDomain,
  type HeldEpoch,
  type HoldDomain,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import { StorageService, storageHostKey } from '@omne-harness/sql-contract/cordis'
import { validateConfig, type SqliteStorageConfig } from './config.ts'
import { leaseKeyOf } from './leases.ts'
import { createSqliteStorage } from './provider.ts'
import { connectStorage } from './service.ts'

class SqliteStorageService extends StorageService {
  readonly database: SqlStorage['database']
  readonly registerCombination: SqlStorage['registerCombination']
  readonly commit: SqlStorage['commit']
  readonly query: SqlStorage['query']
  readonly read: SqlStorage['read']
  override readonly hold: HoldDomain | undefined = undefined
  override readonly holding: HeldEpoch | undefined = undefined

  constructor(ctx: Context, storage: SqlStorage, hold?: HoldDomain, holding?: HeldEpoch) {
    super(ctx)
    if (hold !== undefined) this.hold = hold
    if (holding !== undefined) this.holding = holding
    this.database = storage.database
    this.registerCombination = input => storage.registerCombination(input)
    this.commit = (input, options) => storage.commit(input, options)
    this.query = identity => storage.query(identity)
    this.read = (input, options) => storage.read(input, options)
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

export type StorageServiceConfig = Readonly<{ socket: string; holder?: string }>

/** The storage a worker assembles: the same operations, answered by the storage service of its assembly. */
export const SqliteStorageServicePlugin = definePlugin({
  name: 'sqlite-storage-service',
  Config: {
    '~standard': {
      version: 1,
      vendor: 'omne-harness-sqlite-provider',
      validate(value: unknown) {
        const { socket, holder } = (value ?? {}) as { socket?: unknown; holder?: unknown }
        if (typeof socket !== 'string' || socket === '')
          return { issues: [{ message: 'socket must name the storage service socket' }] }
        if (holder !== undefined && (typeof holder !== 'string' || holder === ''))
          return { issues: [{ message: 'holder must name what this process holds domains as' }] }
        return { value: holder === undefined ? { socket } : { socket, holder } }
      },
    },
  },
  inject: [storageHostKey],
  async apply(ctx, config) {
    const { holder } = config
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
