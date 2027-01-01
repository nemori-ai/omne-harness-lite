import type { SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { material } from './materials.ts'
import { DELIVERY_HANDLER } from './delivery-schema.ts'
import { TERMINAL_FACT } from './terminal-schema.ts'
import { PLAN_FACT, WAIT_ACCEPTED_FACT, WAIT_BASIS_FACT } from './request-schema.ts'
import { WAIT_HANDLER, WAIT_PROTOCOL } from './independent-schema.ts'
import {
  WAIT_FORM_REPLY_MIGRATION,
  WAIT_FROM_PLATFORM_MIGRATION,
  WAIT_MIGRATION,
  WAIT_MIGRATIONS,
  WAIT_PLANNER,
  WAIT_WRITER,
} from './wait-schema.ts'
import { waitTables } from './relational-ddl.ts'
export function independentWaitSqlMaterials(): Pick<
  SqlMaterialCatalog,
  'participants' | 'migrations' | 'readHandlers'
> {
  const planner = material('wait-plan'),
    writer = material('wait-write'),
    migration = material('wait-tables'),
    formReply = material('wait-form-reply'),
    fromPlatform = material('wait-from-platform')
  const reader = material('independent-read'),
    delivery = material('delivery-read')
  return {
    participants: [
      {
        participant: WAIT_PLANNER,
        protocol: WAIT_PROTOCOL,
        moduleUrl: planner.moduleUrl,
        codeDigest: planner.digest,
        ownedTables: [],
        readTables: [...waitTables],
        requiresFacts: [TERMINAL_FACT],
        providesFacts: [WAIT_BASIS_FACT],
        allowedFunctions: [],
        grouping: 'groupable',
      },
      {
        participant: WAIT_WRITER,
        protocol: WAIT_PROTOCOL,
        moduleUrl: writer.moduleUrl,
        codeDigest: writer.digest,
        ownedTables: [...waitTables],
        readTables: [],
        requiresFacts: [WAIT_BASIS_FACT, PLAN_FACT],
        providesFacts: [WAIT_ACCEPTED_FACT],
        allowedFunctions: [],
        grouping: 'groupable',
      },
    ],
    migrations: [
      {
        ...WAIT_MIGRATION,
        moduleUrl: migration.moduleUrl,
        checksum: migration.digest,
        requires: [],
      },
      {
        ...WAIT_FORM_REPLY_MIGRATION,
        moduleUrl: formReply.moduleUrl,
        checksum: formReply.digest,
        requires: [WAIT_MIGRATION],
      },
      {
        ...WAIT_FROM_PLATFORM_MIGRATION,
        moduleUrl: fromPlatform.moduleUrl,
        checksum: fromPlatform.digest,
        requires: [WAIT_FORM_REPLY_MIGRATION],
      },
    ],
    readHandlers: [
      {
        handler: DELIVERY_HANDLER,
        protocol: WAIT_PROTOCOL,
        moduleUrl: delivery.moduleUrl,
        codeDigest: delivery.digest,
        ordering: 'snapshot',
        readTables: [
          'hi_wait_pending_v2',
          'hi_wait_inbox_v2',
          'hi_wait_active_v2',
          'hi_wait_cards_v2',
          'hi_wait_preparations_v2',
        ],
        requiresMigrations: WAIT_MIGRATIONS,
        maxRowsRead: 201,
        maxOutputBytes: 8388608,
      },
      {
        handler: WAIT_HANDLER,
        protocol: WAIT_PROTOCOL,
        moduleUrl: reader.moduleUrl,
        codeDigest: reader.digest,
        ordering: 'snapshot',
        readTables: [...waitTables],
        requiresMigrations: WAIT_MIGRATIONS,
        maxRowsRead: 130,
        maxOutputBytes: 8388608,
      },
    ],
  }
}
