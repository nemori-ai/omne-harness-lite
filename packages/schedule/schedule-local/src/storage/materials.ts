import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type {
  MigrationDescriptor,
  ParticipantDescriptor,
  ReadHandlerDescriptor,
} from '@omne-harness/sql-contract'
import {
  GUARD_FACT,
  HANDLER,
  MIGRATION,
  PARTICIPANT,
  PROTOCOL,
  RESULT_FACT,
  TABLES,
} from './schema.ts'
import {
  DELIVERIES_MIGRATION,
  DELIVERIES_TABLES,
  DISPATCH_MIGRATION,
  DISPATCH_TABLES,
  DRB_MIGRATION,
  NOTICES_MIGRATION,
  NOTICES_TABLES,
} from './dispatch-schema.ts'

const OWNED = [...TABLES, ...DISPATCH_TABLES, ...NOTICES_TABLES, ...DELIVERIES_TABLES]

export type ScheduleManagementSqlMaterials = Readonly<{
  participants: readonly ParticipantDescriptor[]
  migrations: readonly MigrationDescriptor[]
  readHandlers: readonly ReadHandlerDescriptor[]
}>
function file(name: string) {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const url = new URL(`./${name}.${extension}`, import.meta.url)
  return {
    moduleUrl: url.href,
    digest: createHash('sha256').update(readFileSync(url)).digest('hex'),
  }
}
export function scheduleManagementSqlMaterials(): ScheduleManagementSqlMaterials {
  const participant = file('participant')
  const migration = file('migration')
  const reader = file('read')
  const dispatchMigration = file('dispatch-migration')
  const noticesMigration = file('notices-migration')
  const drbMigration = file('drb-migration')
  const deliveriesMigration = file('deliveries-migration')
  return {
    participants: [
      {
        participant: PARTICIPANT,
        protocol: PROTOCOL,
        moduleUrl: participant.moduleUrl,
        codeDigest: participant.digest,
        ownedTables: OWNED,
        readTables: [],
        requiresFacts: [GUARD_FACT],
        providesFacts: [RESULT_FACT],
        allowedFunctions: [],
        grouping: 'groupable',
      },
    ],
    migrations: [
      { ...MIGRATION, moduleUrl: migration.moduleUrl, checksum: migration.digest, requires: [] },
      {
        ...DISPATCH_MIGRATION,
        moduleUrl: dispatchMigration.moduleUrl,
        checksum: dispatchMigration.digest,
        requires: [MIGRATION],
      },
      {
        ...NOTICES_MIGRATION,
        moduleUrl: noticesMigration.moduleUrl,
        checksum: noticesMigration.digest,
        requires: [MIGRATION, DISPATCH_MIGRATION],
      },
      {
        ...DRB_MIGRATION,
        moduleUrl: drbMigration.moduleUrl,
        checksum: drbMigration.digest,
        requires: [MIGRATION, DISPATCH_MIGRATION, NOTICES_MIGRATION],
      },
      {
        ...DELIVERIES_MIGRATION,
        moduleUrl: deliveriesMigration.moduleUrl,
        checksum: deliveriesMigration.digest,
        requires: [MIGRATION, DISPATCH_MIGRATION, NOTICES_MIGRATION, DRB_MIGRATION],
      },
    ],
    readHandlers: [
      {
        handler: HANDLER,
        protocol: PROTOCOL,
        moduleUrl: reader.moduleUrl,
        codeDigest: reader.digest,
        ordering: 'snapshot',
        readTables: OWNED,
        requiresMigrations: [
          MIGRATION,
          DISPATCH_MIGRATION,
          NOTICES_MIGRATION,
          DRB_MIGRATION,
          DELIVERIES_MIGRATION,
        ],
        maxRowsRead: 505,
        maxOutputBytes: 8 * 1024 * 1024,
      },
    ],
  }
}
export {
  PARTICIPANT as scheduleManagementPersistenceParticipant,
  PROTOCOL as scheduleManagementPersistenceProtocol,
  HANDLER as scheduleManagementReadHandler,
  GUARD_FACT as scheduleManagementGuardsFact,
  RESULT_FACT as scheduleManagementResultFact,
}
