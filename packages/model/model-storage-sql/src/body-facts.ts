import { createHash } from 'node:crypto'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantPort, ParticipantReply } from '@omne-harness/sql-contract/worker'
import { REQUEST_CHUNK, REQUEST_MANIFEST } from './chunk-schema.ts'
import { insert } from './rows.ts'
import { count, FactError, text, type WriteFacts } from './write-facts.ts'

const stored: ParticipantReply = { kind: 'participated', response: {} }

export const chunkDigest = (body: string): string => createHash('sha256').update(body).digest('hex')

const OWNED_SQL = `SELECT 1 FROM md_call c
  WHERE c.tenant = md_request.tenant AND c.call = md_request.call
    AND c.request_digest = md_request.digest AND c.request IS NOT NULL`

const REFERENCED = `EXISTS (SELECT 1 FROM md_request r
  WHERE r.tenant = md_chunk.tenant AND r.chunk = md_chunk.chunk)`

const DELETE_STALE_SQL = `DELETE FROM md_chunk
  WHERE tenant = ? AND since IS NOT NULL AND since <= ? AND NOT ${REFERENCED}`

const MARK_UNREFERENCED_SQL = `UPDATE md_chunk SET since = ?
  WHERE tenant = ? AND since IS NULL AND NOT ${REFERENCED}`

const MARK_REFERENCED_SQL =
  'UPDATE md_chunk SET since = NULL WHERE tenant = ? AND chunk = ? AND since IS NOT NULL'

const WHOLE_SQL = `SELECT COUNT(*) FROM md_request r
  JOIN md_chunk c ON c.tenant = r.tenant AND c.chunk = r.chunk
  WHERE r.tenant = ? AND r.call = ? AND r.digest = ? AND r.total = ?`

type BodyRef = Readonly<{ tenant: string; call: string; digest: string; total: number }>

function putChunkRow(
  port: ParticipantPort,
  ref: BodyRef,
  seq: number,
  chunk: string,
  body: string | null,
): void {
  if (body !== null) {
    if (chunkDigest(body) !== chunk) throw new FactError('chunk')
    insert(
      port,
      REQUEST_CHUNK,
      { tenant: ref.tenant, chunk, body, since: null },
      'ON CONFLICT (tenant, chunk) DO NOTHING',
    )
  }
  port.execute(MARK_REFERENCED_SQL, [ref.tenant, chunk])
  insert(
    port,
    REQUEST_MANIFEST,
    { ...ref, seq, chunk },
    'ON CONFLICT (tenant, call, digest, seq) DO NOTHING',
  )
}

export function sweepBodies(port: ParticipantPort, tenant: string): void {
  port.execute(`DELETE FROM md_request WHERE tenant = ? AND NOT EXISTS (${OWNED_SQL})`, [tenant])
}

function whole(port: ParticipantPort, ref: BodyRef): boolean {
  const found = port.execute(WHOLE_SQL, [ref.tenant, ref.call, ref.digest, BigInt(ref.total)])
    .rows[0]?.[0]
  return (
    found !== undefined && found !== null && BigInt(found as bigint | number) === BigInt(ref.total)
  )
}

export function putChunk(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  const total = count(facts['total'], 'total', 1)
  const seq = count(facts['seq'], 'seq', 0)
  if (seq >= total) throw new FactError('seq')
  const body = facts['body']
  if (typeof body !== 'string') throw new FactError('body')
  const ref = {
    tenant: text(facts['tenant'], 'tenant'),
    call: text(facts['call'], 'call'),
    digest: text(facts['digest'], 'digest'),
    total,
  }
  if (facts['sweep'] === true) sweepBodies(port, ref.tenant)
  putChunkRow(port, ref, seq, text(facts['chunk'], 'chunk'), body)
  return stored
}

export function discardBody(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  port.execute(
    `DELETE FROM md_request WHERE tenant = ? AND call = ? AND digest = ? AND NOT EXISTS (${OWNED_SQL})`,
    [text(facts['tenant'], 'tenant'), text(facts['call'], 'call'), text(facts['digest'], 'digest')],
  )
  return stored
}

export function writeBody(port: ParticipantPort, facts: WriteFacts): string | null {
  const { tenant, call, expected, row } = facts
  if (row === null) return null
  if (expected !== null) {
    if (row['request'] === null)
      port.execute('DELETE FROM md_request WHERE tenant = ? AND call = ?', [tenant, call])
    return null
  }
  const { body } = facts
  if (body === null) throw new FactError('body')
  if (row['request_digest'] !== body.digest) throw new FactError('body.digest')
  if (body.sweep) sweepBodies(port, tenant)
  const ref = { tenant, call, digest: body.digest, total: body.chunks.length }
  const carried = new Map(body.carried.map(item => [item.seq, item.text]))
  body.chunks.forEach((chunk, seq) => putChunkRow(port, ref, seq, chunk, carried.get(seq) ?? null))
  if (!whole(port, ref)) return 'chunks-missing'
  port.execute(DELETE_STALE_SQL, [tenant, BigInt(body.staleBefore)])
  port.execute(MARK_UNREFERENCED_SQL, [BigInt(body.at), tenant])
  return null
}
