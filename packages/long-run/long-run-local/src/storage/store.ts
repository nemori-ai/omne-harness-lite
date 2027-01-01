import { randomUUID } from 'node:crypto'
import type { LongRunStore, StoreAnswer, StoreRead } from '@omne-harness/long-run'
import { soleReply, type JsonValue, type SqlStorage } from '@omne-harness/sql-contract'
import type { ReadName } from './read.ts'
import { HANDLER, PARTICIPANT, PROTOCOL } from './schema.ts'

/** Where the books of one tenant are stored, and under which storage combination. */
export type TenantBinding = Readonly<{
  transactionDomain: string
  combinationVersion: string
  manifestDigest: string
}>

export type LongRunSqlOptions = Readonly<{
  storage: SqlStorage
  /** The binding of a tenant now. Null: the tenant has no storage domain to write to. */
  bind(tenant: string): Promise<TenantBinding | null>
}>

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

/** The books over SQL. A write is not recalled by the storage: it stands on the version it names, and a repeat finds the operation it was. */
export function createSqlLongRunStore(options: LongRunSqlOptions): LongRunStore {
  const scopeOf = (tenant: string) => ({ kind: 'tenant', tenant }) as const

  async function write<T>(tenant: string, command: unknown): Promise<StoreAnswer<T>> {
    try {
      const binding = await options.bind(tenant)
      if (binding === null) return { kind: 'rolled-back', said: 'the tenant has no storage domain' }
      const { transactionDomain, combinationVersion, manifestDigest } = binding
      const answer = soleReply(
        await options.storage.commit({
          identity: {
            scope: scopeOf(tenant),
            transactionDomain,
            operation: 'long-run.write',
            protocolVersion: '2',
            operationKey: randomUUID(),
            recall: 'never',
          },
          combinationVersion,
          manifestDigest,
          commands: [
            { participant: PARTICIPANT, facts: { script: 'write', command: json(command) } },
          ],
        }),
      )
      if (answer.kind === 'unknown') return { kind: 'unknown' }
      if (answer.kind === 'not-done')
        return { kind: 'rolled-back', said: answer.said, lasting: answer.lasting }
      return { kind: 'committed', value: answer.response as T }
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
    write,
    load: (tenant, line, operation) => read(tenant, 'load', line, operation),
    version: (tenant, line) => read(tenant, 'version', line),
    words: (tenant, line, from, to) => read(tenant, 'words', line, from, to),
    lines: tenant => read(tenant, 'lines'),
    owing: (tenant, now) => read(tenant, 'owing', now),
  }
}
