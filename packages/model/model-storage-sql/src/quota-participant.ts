import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantPort, ParticipantReply } from '@omne-harness/sql-contract/worker'
import { HELD_CALLS_SQL } from './reads.ts'
import { FactError, text } from './write-facts.ts'

const stop = (reason: string): ParticipantReply => ({ kind: 'conflict', basis: { reason } })

const applied = (
  port: ParticipantPort,
  tenant: string,
  slot: string,
  kind: string,
  message: string,
): boolean =>
  port.execute(
    'SELECT 1 FROM md_quota_message WHERE tenant = ? AND slot = ? AND kind = ? AND message = ? LIMIT 1',
    [tenant, slot, kind, message],
  ).rows.length > 0

function remember(
  port: ParticipantPort,
  tenant: string,
  slot: string,
  kind: string,
  message: string,
): void {
  port.execute('INSERT INTO md_quota_message (tenant, slot, kind, message) VALUES (?, ?, ?, ?)', [
    tenant,
    slot,
    kind,
    message,
  ])
}

function number(facts: Readonly<Record<string, JsonValue>>, name: string, least: number): number {
  const value = facts[name]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < least)
    throw new FactError(name)
  return value
}

/** A slot asks the tenant for one more permit, once per message number. */
export function quotaAsk(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  const tenant = text(facts['tenant'], 'tenant')
  const slot = text(facts['slot'], 'slot')
  const message = text(facts['message'], 'message')
  const share = number(facts, 'share', 1)
  if (applied(port, tenant, slot, 'ask', message))
    return { kind: 'participated', response: { applied: false } }
  const row =
    port.execute('SELECT coalesce(sum(allocated), 0) FROM md_quota WHERE tenant = ?', [tenant])
      .rows[0]?.[0] ?? 0n
  port.execute(
    'INSERT OR IGNORE INTO md_quota (tenant, slot, allocated, promised) VALUES (?, ?, 0, 0)',
    [tenant, slot],
  )
  const total = typeof row === 'bigint' || typeof row === 'number' ? BigInt(row) : 0n
  if (total < BigInt(share))
    port.execute('UPDATE md_quota SET allocated = allocated + 1 WHERE tenant = ? AND slot = ?', [
      tenant,
      slot,
    ])
  remember(port, tenant, slot, 'ask', message)
  return { kind: 'participated', response: { applied: true } }
}

/** The tenant takes back one permit, once per message number; the slot already promised it. */
export function quotaGive(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  const tenant = text(facts['tenant'], 'tenant')
  const slot = text(facts['slot'], 'slot')
  const message = `give:${text(facts['message'], 'message')}`
  if (applied(port, tenant, slot, 'give', message))
    return { kind: 'participated', response: { applied: false } }
  port.execute(
    'INSERT OR IGNORE INTO md_quota (tenant, slot, allocated, promised) VALUES (?, ?, 0, 0)',
    [tenant, slot],
  )
  port.execute(
    'UPDATE md_quota SET allocated = max(allocated - 1, 0) WHERE tenant = ? AND slot = ?',
    [tenant, slot],
  )
  remember(port, tenant, slot, 'give', message)
  return { kind: 'participated', response: { applied: true } }
}

/** The slot records a permit it no longer needs, before it tells the tenant. */
export function quotaPromise(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  const tenant = text(facts['tenant'], 'tenant')
  const slot = text(facts['slot'], 'slot')
  const message = `promise:${text(facts['message'], 'message')}`
  if (applied(port, tenant, slot, 'give', message))
    return { kind: 'participated', response: { applied: false } }
  const row = port.execute(
    'SELECT allocated, promised FROM md_quota WHERE tenant = ? AND slot = ? LIMIT 1',
    [tenant, slot],
  ).rows[0]
  if (row === undefined) return stop('quota-missing')
  const held = port.execute(HELD_CALLS_SQL, [tenant]).rows[0]?.[0] ?? 0
  if (
    BigInt(row[0] as bigint | number) -
      BigInt(row[1] as bigint | number) -
      BigInt(held as bigint | number) <=
    0n
  )
    return stop('quota-busy')
  port.execute('UPDATE md_quota SET promised = promised + 1 WHERE tenant = ? AND slot = ?', [
    tenant,
    slot,
  ])
  remember(port, tenant, slot, 'give', message)
  return { kind: 'participated', response: { applied: true } }
}
