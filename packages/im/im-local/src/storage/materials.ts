import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type {
  MigrationDescriptor,
  ParticipantDescriptor,
  ReadHandlerDescriptor,
} from '@omne-harness/sql-contract'
import {
  ALL_TABLES,
  BRIEF_MIGRATION,
  CARD_MIGRATION,
  HANDLER,
  JOB_MIGRATION,
  MIGRATION,
  PARTICIPANT,
  PROTOCOL,
  ROW_LIMIT,
} from './schema.ts'

export type ImSqlMaterials = Readonly<{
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

/** What an assembly adds to its storage combination so that the register can be stored. */
export function imSqlMaterials(): ImSqlMaterials {
  const participant = file('participant')
  const migration = file('migration')
  const cards = file('migration-cards')
  const briefs = file('migration-briefs')
  const jobs = file('migration-jobs')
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
        ...CARD_MIGRATION,
        moduleUrl: cards.moduleUrl,
        checksum: cards.digest,
        requires: [MIGRATION],
      },
      {
        ...BRIEF_MIGRATION,
        moduleUrl: briefs.moduleUrl,
        checksum: briefs.digest,
        requires: [CARD_MIGRATION],
      },
      {
        ...JOB_MIGRATION,
        moduleUrl: jobs.moduleUrl,
        checksum: jobs.digest,
        requires: [BRIEF_MIGRATION],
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
        requiresMigrations: [MIGRATION, CARD_MIGRATION, BRIEF_MIGRATION, JOB_MIGRATION],
        maxRowsRead: 3 * ROW_LIMIT,
        maxOutputBytes: 8 * 1024 * 1024,
      },
    ],
  }
}

export { PARTICIPANT as imPersistenceParticipant }
