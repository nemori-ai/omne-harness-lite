import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantPort, ParticipantReply } from '@omne-harness/sql-contract/worker'
import { decodeValue } from '../codec.ts'
import type { CarriedRelated } from './command-reads.ts'
import { writePrefixRows, type PrefixRow } from './prefix-rows.ts'

export function carriedRelatedOf(value: JsonValue | undefined): CarriedRelated | undefined {
  if (value === undefined || value === null) return undefined
  const { start, ...rest } = decodeValue(value) as CarriedRelated & {
    start?: Readonly<{ origin: string; pieces: readonly Record<string, string>[] }>
  }
  if (start === undefined) return rest
  const pieces = start.pieces.map(piece => ({
    session: String(piece['session']),
    epoch: String(piece['epoch']),
    upto: BigInt(String(piece['upto'])),
  }))
  return { ...rest, start: { origin: start.origin, pieces } }
}

export function runPrefixImport(
  facts: Readonly<Record<string, JsonValue>>,
  port: ParticipantPort,
): ParticipantReply {
  const { tenant, rows } = facts
  if (typeof tenant !== 'string' || !Array.isArray(rows))
    return { kind: 'unsupported', basis: { reason: 'prefix rows are incomplete' } }
  writePrefixRows(port, tenant, rows as unknown as readonly PrefixRow[])
  return { kind: 'participated', response: { kind: 'imported' } }
}
