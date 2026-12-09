import type { JsonValue } from '@omne-harness/sql-contract'
import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { keptChoices } from './adoption.ts'
import { CHOICE_MIGRATION } from './execution-record-schema.ts'

const PAGE = 200
const TEXT_ALONE = '"choice":"original","mediaType":null'
const NEXT = `SELECT tenant, session, reference, payload FROM er_request_choice
  WHERE (tenant, session, reference) > (?, ?, ?) ORDER BY tenant, session, reference LIMIT ${PAGE}`

const migration: MigrationModule = {
  owner: CHOICE_MIGRATION.owner,
  id: CHOICE_MIGRATION.id,
  up(port) {
    let after = ['', '', '']
    for (;;) {
      const { rows } = port.execute(NEXT, after)
      for (const row of rows) {
        const [tenant, session, reference, payload] = row.map(String)
        const kept = keptChoices(JSON.parse(payload ?? '') as JsonValue[])
        if (kept !== payload)
          port.execute(
            'UPDATE er_request_choice SET payload = ? WHERE tenant = ? AND session = ? AND reference = ?',
            [kept, tenant ?? '', session ?? '', reference ?? ''],
          )
        after = [tenant ?? '', session ?? '', reference ?? '']
      }
      if (rows.length < PAGE) return
    }
  },
  verify(port) {
    const found = port.execute(
      'SELECT 1 FROM er_request_choice WHERE instr(payload, ?) > 0 LIMIT 1',
      [TEXT_ALONE],
    )
    return found.rows.length === 0
      ? { kind: 'verified' }
      : {
          kind: 'failed',
          diagnostic: 'a request choice row still lists a block that is text alone',
        }
  },
}
export default migration
