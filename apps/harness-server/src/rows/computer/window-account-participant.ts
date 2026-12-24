import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import type { z } from 'zod'
import {
  LOCK_TABLE,
  MOST_WINDOWS,
  TERM_TABLE,
  WAY_TABLE,
  WINDOW_ACCOUNT,
  WINDOW_TABLE,
  windowAccountFactSchema,
} from './window-account-material.ts'

type Written = Exclude<z.infer<typeof windowAccountFactSchema>, { do: 'take' }>
function rowOf(asked: Written): readonly [string, string, string, string, string | null] {
  switch (asked.do) {
    case 'keep':
      return [WINDOW_TABLE, 'window', asked.window, 'owner', asked.owner]
    case 'lock':
      return [LOCK_TABLE, 'lock', asked.lock, 'owed', asked.owed && JSON.stringify(asked.owed)]
    case 'way':
      return [WAY_TABLE, 'way', asked.way, 'touched', asked.touched]
  }
}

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
      const ways = port
        .execute(`SELECT way FROM ${WAY_TABLE} ORDER BY way LIMIT ${String(MOST_WINDOWS)}`, [])
        .rows.map(([way]) => String(way))
      return { kind: 'participated', response: { term: term + 1, windows, locks, ways } }
    }
    if (asked.term !== term) return { kind: 'participated', response: { kept: false } }
    const [table, name, key, value, told] = rowOf(asked)
    if (told === null) port.execute(`DELETE FROM ${table} WHERE ${name} = ?`, [key])
    else
      port.execute(
        `INSERT INTO ${table} (${name}, ${value}) VALUES (?, ?) ON CONFLICT(${name}) DO UPDATE SET ${value} = excluded.${value}`,
        [key, told],
      )
    return { kind: 'participated', response: { kept: true } }
  },
} satisfies ParticipantModule
