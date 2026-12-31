import { randomUUID } from 'node:crypto'
import type { Kept, Reviews } from '@omne-harness/guardian'
import { soleReply, type JsonValue, type SqlStorage } from '@omne-harness/sql-contract'
import { z } from 'zod'
import type { ReadName } from './read.ts'
import { keptSchema } from './record.ts'
import { HANDLER, PARTICIPANT, PROTOCOL } from './schema.ts'

/** Where one tenant's reviews are stored, and under which storage combination. */
export type TenantBinding = Readonly<{
  transactionDomain: string
  combinationVersion: string
  manifestDigest: string
}>
export type ReviewsSqlOptions = Readonly<{
  storage: SqlStorage
  /** The binding of a tenant now. Null: the tenant has no storage domain to write to. */
  bind(tenant: string): Promise<TenantBinding | null>
}>

const json = (value: unknown): JsonValue => JSON.parse(JSON.stringify(value)) as JsonValue
const many = z.array(keptSchema)

/** The reviews over SQL. What cannot be read, and a write nobody knows the end of, throws: neither is an empty answer. */
export function createSqlReviews({ storage, bind }: ReviewsSqlOptions): Reviews {
  const scopeOf = (tenant: string) => ({ kind: 'tenant', tenant }) as const
  async function boundTo(tenant: string): Promise<TenantBinding> {
    const binding = await bind(tenant)
    if (binding === null) throw new Error('the tenant has no storage of reviews')
    return binding
  }

  async function ask(tenant: string, name: ReadName, ...args: (string | number)[]) {
    const { transactionDomain } = await boundTo(tenant)
    const requestKey = randomUUID()
    const result = await storage.read({
      domain: { scope: scopeOf(tenant), transactionDomain },
      handler: HANDLER,
      protocol: PROTOCOL,
      requestKey,
      input: { read: name, args },
    })
    if (result.kind !== 'read' || result.requestKey !== requestKey)
      throw new Error('the reviews cannot be read')
    return result.output
  }

  return {
    read: async ({ tenant }, id): Promise<Kept | null> =>
      keptSchema.nullable().parse(await ask(tenant, 'read', id)),
    lately: async ({ tenant }, line, last, most) =>
      many.parse(await ask(tenant, 'lately', line, last, most)),
    latest: async ({ tenant }, most) => many.parse(await ask(tenant, 'latest', most)),
    async keep({ tenant }, before, next) {
      const { transactionDomain, combinationVersion, manifestDigest } = await boundTo(tenant)
      const result = await storage.commit({
        identity: {
          scope: scopeOf(tenant),
          transactionDomain,
          operation: 'guardian.keep',
          protocolVersion: '2',
          operationKey: randomUUID(),
          recall: 'never',
        },
        combinationVersion,
        manifestDigest,
        commands: [
          {
            participant: PARTICIPANT,
            facts: { script: 'keep', command: json({ before, next }) },
          },
        ],
      })
      const answer = soleReply(result)
      if (answer.kind !== 'replied')
        throw new Error(`a review was not kept (${answer.kind}): ${answer.said}`)
      return z.boolean().parse(answer.response)
    },
  }
}
