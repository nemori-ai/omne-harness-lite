import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { CALL_RECORD_KEY, awaitsFinal } from '@omne-harness/tool'
import type { ToolState } from '@omne-harness/tool-contract'
import { readCallRecords } from './call-records.ts'

/** Whether a call still goes on, for an owner in another domain whose data lives as long as the call. A call whose record is gone has ended. */
export async function readToolCallGoing(
  storage: Pick<SqlStorage, 'read'>,
  domain: DomainRef,
  request: Readonly<{ tenant: string; call: string }>,
): Promise<'going' | 'ended' | 'unknown'> {
  const records = await readCallRecords(storage, domain, { ...request, key: CALL_RECORD_KEY })
  if (records === undefined) return 'unknown'
  if (records.length === 0) return 'ended'
  const state = (records[0] as { record?: { call?: { state?: unknown } } }).record?.call?.state as
    | { phase?: unknown; execution?: { kind?: unknown } }
    | undefined
  if (typeof state?.phase !== 'string' || typeof state.execution?.kind !== 'string')
    return 'unknown'
  return awaitsFinal(state as ToolState) ? 'going' : 'ended'
}
