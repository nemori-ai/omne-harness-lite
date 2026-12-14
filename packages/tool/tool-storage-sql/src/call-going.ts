import { randomUUID } from 'node:crypto'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { CALL_RECORD_KEY, awaitsFinal } from '@omne-harness/tool'
import type { ToolState } from '@omne-harness/tool-contract'
import { LEDGER_READ_HANDLER, PROTOCOL } from './worker/schema.ts'

/** Whether a call still goes on, for an owner in another domain whose data lives as long as the call. A call whose record is gone has ended. */
export async function readToolCallGoing(
  storage: Pick<SqlStorage, 'read'>,
  domain: DomainRef,
  request: Readonly<{ tenant: string; call: string }>,
): Promise<'going' | 'ended' | 'unknown'> {
  const answer = await storage.read({
    domain,
    handler: LEDGER_READ_HANDLER,
    protocol: PROTOCOL,
    requestKey: randomUUID(),
    input: { tenant: request.tenant, kind: 'call', name: request.call, key: CALL_RECORD_KEY },
  })
  if (answer.kind !== 'read') return 'unknown'
  const records = (answer.output as { records?: unknown } | null)?.records
  if (!Array.isArray(records)) return 'unknown'
  if (records.length === 0) return 'ended'
  const state = (records[0] as { record?: { call?: { state?: unknown } } }).record?.call?.state as
    | { phase?: unknown; execution?: { kind?: unknown } }
    | undefined
  if (typeof state?.phase !== 'string' || typeof state.execution?.kind !== 'string')
    return 'unknown'
  return awaitsFinal(state as ToolState) ? 'going' : 'ended'
}
