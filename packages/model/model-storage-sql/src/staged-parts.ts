import type { JsonValue } from '@omne-harness/sql-contract'
import {
  packText,
  type ParticipantPort,
  type ParticipantReply,
} from '@omne-harness/sql-contract/worker'
import type { Row } from './documents.ts'
import { encodedBytes } from './request-body.ts'
import { count, FactError, isFactRecord, text, type StagedRange } from './write-facts.ts'

/** How one write goes to storage: the rows it carries itself, and the content rows staged ahead of it. */
export type SplitParts = Readonly<{
  carried: readonly Row[]
  batches: readonly (readonly Row[])[]
  adopt: readonly StagedRange[]
}>

const sizeOf = (row: Row): number => encodedBytes(String(row['payload']))

function rangesOf(rows: readonly Row[]): StagedRange[] {
  const ranges: StagedRange[] = []
  for (const row of rows) {
    const [seq, block, part] = [Number(row['seq']), Number(row['block']), Number(row['part'])]
    const last = ranges[ranges.length - 1]
    if (last !== undefined && last.seq === seq && last.block === block && last.to + 1 === part)
      ranges[ranges.length - 1] = { ...last, to: part }
    else ranges.push({ seq, block, from: part, to: part })
  }
  return ranges
}

/** Content rows are staged when together they are above the budget: batches of at most the budget, each row whole. */
export function splitParts(rows: readonly Row[], bytes: number): SplitParts {
  const content = rows.filter(row => row['kind'] === 'append')
  if (content.reduce((sum, row) => sum + sizeOf(row), 0) <= bytes)
    return { carried: rows, batches: [], adopt: [] }
  const batches: Row[][] = []
  let used = 0
  for (const row of content) {
    const size = sizeOf(row)
    const batch = batches[batches.length - 1]
    if (batch === undefined || used + size > bytes) {
      batches.push([row])
      used = size
    } else {
      batch.push(row)
      used += size
    }
  }
  return {
    carried: rows.filter(row => row['kind'] !== 'append'),
    batches,
    adopt: rangesOf(content),
  }
}

const done: ParticipantReply = { kind: 'participated', response: {} }

export function stageParts(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  const tenant = text(facts['tenant'], 'tenant')
  const call = text(facts['call'], 'call')
  const rows = facts['rows']
  if (!Array.isArray(rows)) throw new FactError('rows')
  for (const row of rows) {
    if (!isFactRecord(row)) throw new FactError('rows')
    const payload = row['payload']
    if (typeof payload !== 'string') throw new FactError('rows.payload')
    port.execute(
      'INSERT OR REPLACE INTO md_part_staged (tenant, call, seq, block, part, payload) VALUES (?, ?, ?, ?, ?, ?)',
      [
        tenant,
        call,
        BigInt(count(row['seq'], 'rows.seq', 0)),
        BigInt(count(row['block'], 'rows.block', 0)),
        BigInt(count(row['part'], 'rows.part', 0)),
        packText(payload),
      ],
    )
  }
  return done
}

export function discardStaged(port: ParticipantPort, tenant: string, call: string): void {
  port.execute('DELETE FROM md_part_staged WHERE tenant = ? AND call = ?', [tenant, call])
}

export function discardParts(
  port: ParticipantPort,
  facts: Readonly<Record<string, JsonValue>>,
): ParticipantReply {
  discardStaged(port, text(facts['tenant'], 'tenant'), text(facts['call'], 'call'))
  return done
}

const ADOPT_SQL = `INSERT INTO md_part (tenant, call, seq, block, part, kind, payload)
  SELECT tenant, call, seq, block, part, 'append', payload FROM md_part_staged
  WHERE tenant = ? AND call = ? AND seq = ? AND block = ? AND part BETWEEN ? AND ?`

/** Moves the staged rows a write names into the parts of its call; false when one of them is not there. */
export function adoptStaged(
  port: ParticipantPort,
  tenant: string,
  call: string,
  ranges: readonly StagedRange[],
): boolean {
  for (const { seq, block, from, to } of ranges) {
    const moved = port.execute(ADOPT_SQL, [
      tenant,
      call,
      BigInt(seq),
      BigInt(block),
      BigInt(from),
      BigInt(to),
    ]).changes
    if (moved !== BigInt(to - from + 1)) return false
  }
  discardStaged(port, tenant, call)
  return true
}
