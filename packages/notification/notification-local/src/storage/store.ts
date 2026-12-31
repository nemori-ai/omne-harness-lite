import { randomUUID } from 'node:crypto'
import type { TenantId } from '@omne-harness/notification-contract'
import type { NotificationStore, StoreAnswer, StoreRead } from '@omne-harness/notification'
import { soleReply, type JsonValue, type SqlStorage } from '@omne-harness/sql-contract'
import type { ReadName } from './read.ts'
import { HANDLER, PARTICIPANT, PROTOCOL, type ScriptName } from './schema.ts'

/** Where one tenant's notifications are stored, and under which storage combination. */
export type TenantBinding = Readonly<{
  transactionDomain: string
  combinationVersion: string
  manifestDigest: string
}>

export type NotificationSqlOptions = Readonly<{
  storage: SqlStorage
  /** The binding of a tenant now. Null: the tenant has no storage domain to write to. */
  bind(tenant: TenantId): Promise<TenantBinding | null>
}>

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

/** The repository over SQL. A commit is not recalled by the storage: each script is idempotent on the facts it reads. */
export function createSqlNotificationStore(options: NotificationSqlOptions): NotificationStore {
  const scopeOf = (tenant: TenantId) => ({ kind: 'tenant', tenant }) as const

  async function commit<T>(
    tenant: TenantId,
    script: ScriptName,
    command: unknown,
  ): Promise<StoreAnswer<T>> {
    try {
      const binding = await options.bind(tenant)
      if (binding === null) return { kind: 'rolled-back', said: 'the tenant has no storage domain' }
      const { transactionDomain, combinationVersion, manifestDigest } = binding
      const answer = soleReply(
        await options.storage.commit({
          identity: {
            scope: scopeOf(tenant),
            transactionDomain,
            operation: `notification.${script}`,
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
  }

  async function read<T>(
    tenant: TenantId,
    name: ReadName,
    ...args: unknown[]
  ): Promise<StoreRead<T>> {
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
      if (result.kind !== 'read' || result.requestKey !== requestKey) return { kind: 'unavailable' }
      return { kind: 'read', value: result.output as T }
    } catch {
      return { kind: 'unavailable' }
    }
  }

  return {
    accept: (tenant, command) => commit(tenant, 'accept', command),
    mark: (tenant, command) => commit(tenant, 'mark', command),
    snooze: (tenant, command) => commit(tenant, 'snooze', command),
    subscribe: (tenant, command) => commit(tenant, 'subscribe', command),
    setBeat: (tenant, command) => commit(tenant, 'setBeat', command),
    setStrategy: (tenant, command) => commit(tenant, 'setStrategy', command),
    setFocus: (tenant, command) => commit(tenant, 'setFocus', command),
    setCeiling: (tenant, command) => commit(tenant, 'setCeiling', command),
    noteStrategyFailure: (tenant, command) => commit(tenant, 'noteStrategyFailure', command),
    destination: (tenant, command) => commit(tenant, 'destination', command),
    formStrong: (tenant, command) => commit(tenant, 'formStrong', command),
    formBeat: (tenant, command) => commit(tenant, 'formBeat', command),
    remind: (tenant, command) => commit(tenant, 'remind', command),
    recordDelivery: (tenant, command) => commit(tenant, 'recordDelivery', command),
    setPullState: (tenant, command) => commit(tenant, 'setPullState', command),
    closeScope: (tenant, command) => commit(tenant, 'closeScope', command),
    prune: (tenant, command) => commit(tenant, 'prune', command),
    send: (tenant, identity) => read(tenant, 'send', identity),
    box: (tenant, query) => read(tenant, 'box', query),
    notification: (tenant, ref) => read(tenant, 'notification', ref),
    subscription: (tenant, key) => read(tenant, 'subscription', key),
    subscriptions: (tenant, recipient) => read(tenant, 'subscriptions', recipient),
    tenantSubscriptions: tenant => read(tenant, 'tenantSubscriptions'),
    beat: (tenant, recipient) => read(tenant, 'beat', recipient),
    strategy: (tenant, recipient) => read(tenant, 'strategy', recipient),
    focus: (tenant, recipient) => read(tenant, 'focus', recipient),
    destinations: (tenant, recipient) => read(tenant, 'destinations', recipient),
    delivery: (tenant, now) => read(tenant, 'delivery', now),
    pendingStrong: (tenant, ref, now) => read(tenant, 'pendingStrong', ref, now),
    unresolved: (tenant, recipient) => read(tenant, 'unresolved', recipient),
    subscriptionsFor: (tenant, source, type) => read(tenant, 'subscriptionsFor', source, type),
    reminded: (tenant, recipient) => read(tenant, 'reminded', recipient),
    attention: (tenant, recipient, identities, limit) =>
      read(tenant, 'attention', recipient, identities, limit),
    pullStates: tenant => read(tenant, 'pullStates'),
  }
}
