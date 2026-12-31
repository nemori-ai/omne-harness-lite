import { randomUUID } from 'node:crypto'
import type { GoalStore, StoreAnswer, StoreRead } from '@omne-harness/goal'
import { soleReply, type JsonValue, type SqlStorage } from '@omne-harness/sql-contract'
import type { ReadName } from './read.ts'
import { HANDLER, PARTICIPANT, PROTOCOL } from './schema.ts'

/** Where one tenant's goals are stored, and under which storage combination. */
export type TenantBinding = Readonly<{
  transactionDomain: string
  combinationVersion: string
  manifestDigest: string
}>

export type GoalSqlOptions = Readonly<{
  storage: SqlStorage
  /** The binding of a tenant now. Null: the tenant has no storage domain to write to. */
  bind(tenant: string): Promise<TenantBinding | null>
}>

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

/** The goals over SQL. A commit is not recalled by the storage: the write stands only on the version it names. */
export function createSqlGoalStore(options: GoalSqlOptions): GoalStore {
  const scopeOf = (tenant: string) => ({ kind: 'tenant', tenant }) as const

  async function commit<T>(
    tenant: string,
    command: unknown,
    script: 'commit' | 'choose' | 'closure-told' = 'commit',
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
            operation: `goal.${script}`,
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
    tenant: string,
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
    commit: (tenant, command) => commit(tenant, command),
    closureTold: (tenant, session, generation) =>
      commit(tenant, { session, generation }, 'closure-told'),
    latest: (tenant, key) => read(tenant, 'latest', key),
    owing: tenant => read(tenant, 'owing'),
    live: tenant => read(tenant, 'live'),
    examinedBy: (tenant, examiner) => read(tenant, 'examinedBy', examiner),
    chosen: (tenant, session) => read(tenant, 'chosen', session),
    choose: (tenant, session, judge) => commit(tenant, { session, judge }, 'choose'),
  }
}
