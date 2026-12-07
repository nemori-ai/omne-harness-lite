import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { DRB_MIGRATION } from './dispatch-schema.ts'

/** A schedule saved before there was a DRB selects none: the column starts empty for it. */
export default {
  ...DRB_MIGRATION,
  up(port) {
    port.execute('ALTER TABLE sc_schedules ADD COLUMN drb_ref TEXT', [])
    port.execute(
      "UPDATE sc_schedules SET drb_ref = json_extract(record, '$.view.definition.purpose.work.session.drbRef')",
      [],
    )
    port.execute('CREATE INDEX sc_schedules_drb ON sc_schedules(owner, drb_ref)', [])
  },
  verify(port) {
    port.execute('SELECT drb_ref FROM sc_schedules LIMIT 0', [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
