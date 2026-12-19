import type { SqlCell } from '@omne-harness/sql-contract/worker'
import type { ReadHandlerModule } from '@omne-harness/sql-contract/worker'
import { SECRET_REVISION_TABLE } from './secret-revision.ts'
import {
  SETTINGS_REVISION_PROTOCOL,
  SETTINGS_REVISION_READ,
  settingsRevisionResultSchema,
} from './settings-revision.ts'

const cell = (value: SqlCell | undefined): string =>
  typeof value === 'number' || typeof value === 'bigint' ? String(value) : '0'

export default {
  handler: SETTINGS_REVISION_READ,
  protocol: SETTINGS_REVISION_PROTOCOL,
  read(_input, port) {
    const states = port.execute(
      "SELECT count(*), coalesce(sum(CAST(json_extract(record, '$.state.revision') AS INTEGER)), 0) FROM st_states LIMIT 1",
      [],
    ).rows[0]
    const targets = port.execute(
      "SELECT count(*), coalesce(sum(CAST(json_extract(record, '$.projection.ownerRevision') AS INTEGER)), 0) FROM st_targets LIMIT 1",
      [],
    ).rows[0]
    const secrets = port.execute(
      `SELECT coalesce(sum(revision), 0) FROM ${SECRET_REVISION_TABLE} LIMIT 1`,
      [],
    ).rows[0]
    return {
      kind: 'read',
      output: settingsRevisionResultSchema.parse({
        revision: [
          cell(states?.[0]),
          cell(states?.[1]),
          cell(targets?.[0]),
          cell(targets?.[1]),
          cell(secrets?.[0]),
        ].join(':'),
      }),
    }
  },
} satisfies ReadHandlerModule
