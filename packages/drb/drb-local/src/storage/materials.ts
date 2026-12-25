import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type {
  MigrationDescriptor,
  ParticipantDescriptor,
  ReadHandlerDescriptor,
} from '@omne-harness/sql-contract'
import {
  ALL_TABLES,
  CONSUMERS_MIGRATION,
  FOLLOW_MIGRATION,
  HANDLER,
  HOLDERS_MIGRATION,
  MIGRATION,
  ONLY_FOR_MIGRATION,
  PARTICIPANT,
  PROTOCOL,
  ROW_LIMIT,
} from './schema.ts'

export type DrbSqlMaterials = Readonly<{
  participants: readonly ParticipantDescriptor[]
  migrations: readonly MigrationDescriptor[]
  readHandlers: readonly ReadHandlerDescriptor[]
}>

function file(name: string) {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const url = new URL(`./${name}.${extension}`, import.meta.url)
  const digest = createHash('sha256').update(readFileSync(url)).digest('hex')
  return { moduleUrl: url.href, digest }
}

/** What an assembly adds to its storage combination so that DRBs can be stored. */
export function drbSqlMaterials(): DrbSqlMaterials {
  const participant = file('participant')
  const migration = file('migration')
  const consumers = file('migration-consumers')
  const follow = file('migration-follow')
  const onlyFor = file('migration-only-for')
  const holders = file('migration-holders')
  const reader = file('read')
  return {
    participants: [
      {
        participant: PARTICIPANT,
        protocol: PROTOCOL,
        moduleUrl: participant.moduleUrl,
        codeDigest: participant.digest,
        ownedTables: ALL_TABLES,
        readTables: [],
        requiresFacts: [],
        providesFacts: [],
        allowedFunctions: [],
        grouping: 'groupable',
      },
    ],
    migrations: [
      { ...MIGRATION, moduleUrl: migration.moduleUrl, checksum: migration.digest, requires: [] },
      {
        ...CONSUMERS_MIGRATION,
        moduleUrl: consumers.moduleUrl,
        checksum: consumers.digest,
        requires: [MIGRATION],
      },
      {
        ...FOLLOW_MIGRATION,
        moduleUrl: follow.moduleUrl,
        checksum: follow.digest,
        requires: [CONSUMERS_MIGRATION],
      },
      {
        ...ONLY_FOR_MIGRATION,
        moduleUrl: onlyFor.moduleUrl,
        checksum: onlyFor.digest,
        requires: [FOLLOW_MIGRATION],
      },
      {
        ...HOLDERS_MIGRATION,
        moduleUrl: holders.moduleUrl,
        checksum: holders.digest,
        requires: [ONLY_FOR_MIGRATION],
      },
    ],
    readHandlers: [
      {
        handler: HANDLER,
        protocol: PROTOCOL,
        moduleUrl: reader.moduleUrl,
        codeDigest: reader.digest,
        ordering: 'snapshot',
        readTables: ALL_TABLES,
        requiresMigrations: [
          MIGRATION,
          CONSUMERS_MIGRATION,
          FOLLOW_MIGRATION,
          ONLY_FOR_MIGRATION,
          HOLDERS_MIGRATION,
        ],
        maxRowsRead: 4 * ROW_LIMIT,
        maxOutputBytes: 8 * 1024 * 1024,
      },
    ],
  }
}

export { PARTICIPANT as drbPersistenceParticipant }
