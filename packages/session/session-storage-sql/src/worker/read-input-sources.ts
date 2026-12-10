import type { JsonValue } from '@omne-harness/sql-contract'
import { plainOf } from '../codec.ts'
import { readEntryText } from '../entry-codec.ts'
import { big, handler, oneRow, packed, PAGE_ROWS, rowsOf, scopeOf, text } from './support.ts'

const MAX_INPUTS = 1_000
const MAX_PAGES = 50
const PAST_EVERY_POSITION = 9_007_199_254_740_991n

/** The source each input was admitted by, and what its producer said, from its routing entry; newest first, until all are seen. */
export default handler('session.input-sources', (raw, port) => {
  const scope = scopeOf(raw)
  const asked = (raw as { inputs?: unknown }).inputs
  if (
    scope === null ||
    !Array.isArray(asked) ||
    asked.length > MAX_INPUTS ||
    !asked.every(input => typeof input === 'string')
  )
    throw new Error('invalid input')
  const bind = [scope.tenant, scope.session]
  const journal = oneRow(
    port,
    'SELECT tail FROM sl_journal WHERE tenant = ? AND session = ? LIMIT 1',
    bind,
  )
  if (journal === undefined) return { kind: 'absent' }
  const missing = new Set<string>(asked)
  const sources: Record<string, string> = {}
  const said: Record<string, JsonValue> = {}
  let below = PAST_EVERY_POSITION
  for (let page = 0; page < MAX_PAGES && missing.size > 0; page += 1) {
    const rows = rowsOf(
      port,
      `SELECT position, entry FROM sl_entry
        WHERE tenant = ? AND session = ? AND kind = 'intake.routed' AND position < ?
        ORDER BY position DESC LIMIT ?`,
      [...bind, below, BigInt(PAGE_ROWS)],
    )
    for (const row of rows) {
      below = big(row['position'])
      const entry = readEntryText(packed(row['entry']), `sl_entry ${text(row['position'])}`)
      const data = plainOf(entry.payload) as {
        input?: unknown
        source?: { name?: unknown }
        said?: JsonValue
      } | null
      const input = typeof data?.input === 'string' ? data.input : undefined
      if (input === undefined || !missing.has(input) || typeof data?.source?.name !== 'string')
        continue
      sources[input] = data.source.name
      if (data.said !== undefined) said[input] = data.said
      missing.delete(input)
    }
    if (rows.length < PAGE_ROWS) break
  }
  return { kind: 'sources', sources, said }
})
