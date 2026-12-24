import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import {
  LOCK_TABLE,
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
      const locks = port
        .execute(
          `SELECT lock, owed FROM ${LOCK_TABLE} ORDER BY lock LIMIT ${String(MOST_WINDOWS)}`,
          [],
        )
        .rows.map(([lock, owed]) => [String(lock), JSON.parse(String(owed)) as string[]])
      return { kind: 'participated', response: { term: term + 1, windows, locks } }
    }
    if (asked.term !== term) return { kind: 'participated', response: { kept: false } }
    const [table, key, value, told] =
      asked.do === 'keep'
        ? [WINDOW_TABLE, asked.window, 'owner', asked.owner]
        : [LOCK_TABLE, asked.lock, 'owed', asked.owed && JSON.stringify(asked.owed)]
    const name = asked.do === 'keep' ? 'window' : 'lock'
    if (told === null) port.execute(`DELETE FROM ${table} WHERE ${name} = ?`, [key])
    else
      port.execute(
        `INSERT INTO ${table} (${name}, ${value}) VALUES (?, ?) ON CONFLICT(${name}) DO UPDATE SET ${value} = excluded.${value}`,
        [key, told],
      )
    return { kind: 'participated', response: { kept: true } }
  },
} satisfies ParticipantModule
