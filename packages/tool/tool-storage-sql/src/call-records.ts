import { randomUUID } from 'node:crypto'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { LEDGER_READ_HANDLER, PROTOCOL } from './worker/schema.ts'

/** What the ledger keeps under one key of one call, read from the domain that keeps the call. Undefined when the read gave no answer. */
export async function readCallRecords(
  storage: Pick<SqlStorage, 'read'>,
  domain: DomainRef,
  at: Readonly<{ tenant: string; call: string; key: string }>,
): Promise<readonly unknown[] | undefined> {
  const answer = await storage.read({
    domain,
    handler: LEDGER_READ_HANDLER,
    protocol: PROTOCOL,
    requestKey: randomUUID(),
    input: { tenant: at.tenant, kind: 'call', name: at.call, key: at.key },
  })
  if (answer.kind !== 'read') return undefined
  const records = (answer.output as { records?: unknown } | null)?.records
  return Array.isArray(records) ? records : undefined
}
