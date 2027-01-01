import { randomUUID } from 'node:crypto'
import type { ImStore, StoreAnswer, StoreRead } from '@omne-harness/im'
import { soleReply, type JsonValue, type SqlStorage } from '@omne-harness/sql-contract'
import type { ReadName } from './read.ts'
import { HANDLER, PARTICIPANT, PROTOCOL } from './schema.ts'

/** Where the register of one tenant is stored, and under which storage combination. */
export type TenantBinding = Readonly<{
  transactionDomain: string
  combinationVersion: string
  manifestDigest: string
}>

export type ImSqlOptions = Readonly<{
  storage: SqlStorage
  /** The binding of a tenant now. Null: the tenant has no storage domain to write to. */
  bind(tenant: string): Promise<TenantBinding | null>
}>

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue

/** The register over SQL. A write is not recalled by the storage: it stands on the versions it names, and a message that is there already makes it a repeat. */
export function createSqlImStore(options: ImSqlOptions): ImStore {
  const scopeOf = (tenant: string) => ({ kind: 'tenant', tenant }) as const

  async function commit<T>(
    tenant: string,
    script: string,
    command: unknown,
  ): Promise<StoreAnswer<T>> {
    try {
      const binding = await options.bind(tenant)
      if (binding === null) return { kind: 'rolled-back' }
      const { transactionDomain, combinationVersion, manifestDigest } = binding
      const answer = soleReply(
        await options.storage.commit({
          identity: {
            scope: scopeOf(tenant),
            transactionDomain,
            operation: 'im.write',
            protocolVersion: '2',
            operationKey: randomUUID(),
            recall: 'never',
          },
          combinationVersion,
          manifestDigest,
          commands: [{ participant: PARTICIPANT, facts: { script, command: json(command) } }],
        }),
      )
      if (answer.kind === 'unknown') return { kind: 'unknown' }
      if (answer.kind === 'not-done') return { kind: 'rolled-back' }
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
    write: (tenant, command) => commit(tenant, 'write', command),
    forgets: (tenant, before) => commit(tenant, 'forgets', before),
    heeds: (tenant, asked) => read(tenant, 'heeds', asked),
    exchange: (tenant, id) => read(tenant, 'exchange', id),
    byKey: (tenant, key) => read(tenant, 'byKey', key),
    words: (tenant, exchange) => read(tenant, 'words', exchange),
    word: (tenant, account, id) => read(tenant, 'word', account, id),
    sending: (tenant, id) => read(tenant, 'sending', id),
    account: (tenant, id) => read(tenant, 'account', id),
    answeredBy: (tenant, session) => read(tenant, 'answeredBy', session),
    sessions: (tenant, home) => read(tenant, 'sessions', home),
    goingOn: (tenant, account, place) => read(tenant, 'goingOn', account, place),
    page: (tenant, before, limit) => read(tenant, 'page', before, limit),
    cards: (tenant, account, ofThese) => read(tenant, 'cards', account, ofThese),
    card: (tenant, account, by) => read(tenant, 'card', account, by),
    brief: (tenant, id) => read(tenant, 'brief', id),
    briefs: tenant => read(tenant, 'briefs'),
    opened: (tenant, session) => read(tenant, 'opened', session),
    answering: tenant => read(tenant, 'answering'),
    answered: tenant => read(tenant, 'answered'),
    job: (tenant, id) => read(tenant, 'job', id),
    jobs: tenant => read(tenant, 'jobs'),
    owing: (tenant, now) => read(tenant, 'owing', now),
  }
}
