import { randomUUID } from 'node:crypto'
import type { TenantId } from '@omne-harness/drb-contract'
import type { DrbStore, StoreAnswer, StoreRead } from '@omne-harness/drb'
import { soleReply, type JsonValue, type SqlStorage } from '@omne-harness/sql-contract'
import type { ReadName } from './read.ts'
import { HANDLER, PARTICIPANT, PROTOCOL, type ScriptName } from './schema.ts'

/** Where one tenant's DRBs are stored, and under which storage combination. */
export type DrbTenantBinding = Readonly<{
  transactionDomain: string
  combinationVersion: string
  manifestDigest: string
}>

export type DrbSqlOptions = Readonly<{
  storage: SqlStorage
  /** The binding of a tenant now. Null: the tenant has no storage domain to write to. */
  bind(tenant: TenantId): Promise<DrbTenantBinding | null>
}>

/** How a store commits one script and runs one read for a tenant: over the storage, or in the test process. */
export type StoreWays = Readonly<{
  commit<T>(tenant: TenantId, script: ScriptName, command: unknown): Promise<StoreAnswer<T>>
  read<T>(tenant: TenantId, name: ReadName, args: readonly unknown[]): Promise<StoreRead<T>>
}>

/** The repository port, each write one script and each read one request. */
export function storeOver({ commit, read }: StoreWays): DrbStore {
  return {
    create: (tenant, command) => commit(tenant, 'create', command),
    adjust: (tenant, command) => commit(tenant, 'adjust', command),
    sleep: (tenant, command) => commit(tenant, 'sleep', command),
    operation: (tenant, command) => commit(tenant, 'operation', command),
    note: (tenant, command) => commit(tenant, 'note', command),
    close: (tenant, command) => commit(tenant, 'close', command),
    pending: (tenant, command) => commit(tenant, 'pending', command),
    dropOutbox: (tenant, id) => commit(tenant, 'dropOutbox', { id }),
    attach: (tenant, command) => commit(tenant, 'attach', command),
    attachEnd: (tenant, command) => commit(tenant, 'attachEnd', command),
    adopt: (tenant, command) => commit(tenant, 'adopt', command),
    subscription: (tenant, command) => commit(tenant, 'subscription', command),
    following: tenant => read(tenant, 'following', []),
    request: (tenant, scope, request) => read(tenant, 'request', [scope, request]),
    get: (tenant, id) => read(tenant, 'get', [id]),
    around: (tenant, ids) => read(tenant, 'around', [ids]),
    inUse: (tenant, after) => read(tenant, 'inUse', [after]),
    list: (tenant, query) => read(tenant, 'list', [query]),
    onlyFor: (tenant, consumer) => read(tenant, 'onlyFor', [consumer]),
    records: (tenant, drb, after, limit) => read(tenant, 'records', [drb, after, limit]),
    touched: (tenant, drb) => read(tenant, 'touched', [drb]),
    operations: (tenant, drb) => read(tenant, 'operations', [drb]),
    outbox: tenant => read(tenant, 'outbox', []),
    pendingOf: (tenant, drb) => read(tenant, 'pendingOf', [drb]),
    allPending: tenant => read(tenant, 'allPending', []),
    adoption: (tenant, key) => read(tenant, 'adoption', [key]),
    usedBy: (tenant, consumer) => read(tenant, 'usedBy', [consumer]),
    users: (tenant, drb) => read(tenant, 'users', [drb]),
  }
}

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

/** The repository over SQL, one transaction domain per tenant. A commit is not recalled by the storage: a script that is run again answers from the facts it reads. */
export function createSqlDrbStore(options: DrbSqlOptions): DrbStore {
  const scopeOf = (tenant: TenantId) => ({ kind: 'tenant', tenant }) as const
  return storeOver({
    async commit<T>(tenant: TenantId, script: ScriptName, command: unknown) {
      try {
        const binding = await options.bind(tenant)
        if (binding === null)
          return { kind: 'rolled-back', said: 'the tenant has no storage domain' }
        const { transactionDomain, combinationVersion, manifestDigest } = binding
        const answer = soleReply(
          await options.storage.commit({
            identity: {
              scope: scopeOf(tenant),
              transactionDomain,
              operation: `drb.${script}`,
              protocolVersion: '2',
              operationKey: randomUUID(),
              recall: 'never',
            },
            combinationVersion,
            manifestDigest,
            commands: [{ participant: PARTICIPANT, facts: { script, command: json(command) } }],
          }),
        )
        if (answer.kind === 'replied') return { kind: 'committed', value: answer.response as T }
        if (answer.kind === 'unknown') return { kind: 'unknown' }
        return { kind: 'rolled-back', said: answer.said, lasting: answer.lasting }
      } catch {
        return { kind: 'unknown' }
      }
    },
    async read<T>(tenant: TenantId, name: ReadName, args: readonly unknown[]) {
      try {
        const binding = await options.bind(tenant)
        if (binding === null) return { kind: 'unavailable' }
        const requestKey = randomUUID()
        const result = await options.storage.read({
          domain: { scope: scopeOf(tenant), transactionDomain: binding.transactionDomain },
          handler: HANDLER,
          protocol: PROTOCOL,
          requestKey,
          input: json({ read: name, args }),
        })
        if (result.kind !== 'read' || result.requestKey !== requestKey)
          return { kind: 'unavailable' }
        return { kind: 'read', value: result.output as T }
      } catch {
        return { kind: 'unavailable' }
      }
    },
  })
}
