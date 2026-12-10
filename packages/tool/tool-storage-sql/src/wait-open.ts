import { randomUUID } from 'node:crypto'
import type { DomainRef, FactCommandV2, SqlStorage } from '@omne-harness/sql-contract'
import { LEDGER_READ_HANDLER, PROTOCOL } from './worker/schema.ts'

export const TOOL_WAIT_OPEN_GUARD = 'tool.wait-open'
export const TOOL_WAIT_OPEN_FACT = { key: 'tool.wait-open', protocol: '1' } as const

/** One wait of one call of a tenant, by the identities the ledger keeps it under. */
export type WaitOpen = Readonly<{ tenant: string; call: string; wait: string }>

/** Holds a commit to the wait being open: a card of it is registered and answered only while the call still waits. */
export function toolWaitOpenGuardFacts(request: WaitOpen): FactCommandV2 {
  return { participant: TOOL_WAIT_OPEN_GUARD, facts: { request: { ...request } } }
}

const OPEN: ReadonlySet<unknown> = new Set(['opening', 'open'])

/** The same question the guard answers inside a commit, asked by a read of the domain that keeps the call: for a commit that lands in another domain. */
export async function readToolWaitOpen(
  storage: Pick<SqlStorage, 'read'>,
  domain: DomainRef,
  request: WaitOpen,
): Promise<'open' | 'closed' | 'absent' | 'unknown'> {
  const answer = await storage.read({
    domain,
    handler: LEDGER_READ_HANDLER,
    protocol: PROTOCOL,
    requestKey: randomUUID(),
    input: {
      tenant: request.tenant,
      kind: 'call',
      name: request.call,
      key: `wait:${request.wait}`,
    },
  })
  if (answer.kind !== 'read') return 'unknown'
  const records = (answer.output as { records?: unknown } | null)?.records
  if (!Array.isArray(records)) return 'unknown'
  if (records.length === 0) return 'absent'
  const stored = (records[0] as { record?: { wait?: { record?: { phase?: unknown } } } }).record
  return OPEN.has(stored?.wait?.record?.phase) ? 'open' : 'closed'
}
