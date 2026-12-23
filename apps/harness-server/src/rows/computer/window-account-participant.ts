import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import {
  MOST_WINDOWS,
  TERM_TABLE,
  WINDOW_ACCOUNT,
  WINDOW_TABLE,
  windowAccountFactSchema,
} from './window-account-material.ts'

export default {
  ...WINDOW_ACCOUNT,
  execute(facts, port) {
    const parsed = windowAccountFactSchema.safeParse(facts)
    if (!parsed.success) return { kind: 'failed', diagnostic: 'computer_windows_invalid_input' }
    const asked = parsed.data
    const term = Number(
      port.execute(`SELECT term FROM ${TERM_TABLE} WHERE one = 1 LIMIT 1`, []).rows[0]?.[0] ?? 0,
    )
    if (asked.do === 'take') {
      port.execute(`UPDATE ${TERM_TABLE} SET term = ? WHERE one = 1`, [term + 1])
      const { rows } = port.execute(
        `SELECT window, owner FROM ${WINDOW_TABLE} ORDER BY window LIMIT ${String(MOST_WINDOWS + 1)}`,
        [],
      )
      if (rows.length > MOST_WINDOWS)
        return { kind: 'failed', diagnostic: 'computer_windows_too_many' }
      const windows = rows.map(([window, owner]) => [String(window), String(owner)])
      return { kind: 'participated', response: { term: term + 1, windows } }
    }
    if (asked.term !== term) return { kind: 'participated', response: { kept: false } }
    if (asked.owner === null)
      port.execute(`DELETE FROM ${WINDOW_TABLE} WHERE window = ?`, [asked.window])
    else
      port.execute(
        `INSERT INTO ${WINDOW_TABLE} (window, owner) VALUES (?, ?) ON CONFLICT(window) DO UPDATE SET owner = excluded.owner`,
        [asked.window, asked.owner],
      )
    return { kind: 'participated', response: { kept: true } }
  },
} satisfies ParticipantModule
