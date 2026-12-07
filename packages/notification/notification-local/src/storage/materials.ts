import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type {
  MigrationDescriptor,
  ParticipantDescriptor,
  ReadHandlerDescriptor,
} from '@omne-harness/sql-contract'
import {
  ALL_TABLES,
  CLOSED_MIGRATION,
  FILTER_MIGRATION,
  HANDLER,
  MEMBERS_MIGRATION,
  MIGRATION,
  PARTICIPANT,
  POST_TYPES_MIGRATION,
  PROTOCOL,
  PULL_MIGRATION,
  ROW_LIMIT,
  STRATEGY_MIGRATION,
} from './schema.ts'

export type NotificationSqlMaterials = Readonly<{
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

/** What an assembly adds to its storage combination so that notifications can be stored. */
export function notificationSqlMaterials(): NotificationSqlMaterials {
  const participant = file('participant')
  const migration = file('migration')
  const members = file('migration-members')
  const strategies = file('migration-strategies')
  const pulls = file('migration-pulls')
  const filters = file('migration-filters')
  const closed = file('migration-closed-scopes')
  const posts = file('migration-post-types')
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
        ...MEMBERS_MIGRATION,
        moduleUrl: members.moduleUrl,
        checksum: members.digest,
        requires: [MIGRATION],
      },
      {
        ...STRATEGY_MIGRATION,
        moduleUrl: strategies.moduleUrl,
        checksum: strategies.digest,
        requires: [MIGRATION],
      },
      {
        ...PULL_MIGRATION,
        moduleUrl: pulls.moduleUrl,
        checksum: pulls.digest,
        requires: [MIGRATION],
      },
      {
        ...FILTER_MIGRATION,
        moduleUrl: filters.moduleUrl,
        checksum: filters.digest,
        requires: [MIGRATION],
      },
      {
        ...CLOSED_MIGRATION,
        moduleUrl: closed.moduleUrl,
        checksum: closed.digest,
        requires: [MIGRATION],
      },
      {
        ...POST_TYPES_MIGRATION,
        moduleUrl: posts.moduleUrl,
        checksum: posts.digest,
        requires: [MIGRATION, STRATEGY_MIGRATION, FILTER_MIGRATION],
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
          MEMBERS_MIGRATION,
          STRATEGY_MIGRATION,
          PULL_MIGRATION,
          FILTER_MIGRATION,
          CLOSED_MIGRATION,
          POST_TYPES_MIGRATION,
        ],
        maxRowsRead: 4 * ROW_LIMIT,
        maxOutputBytes: 8 * 1024 * 1024,
      },
    ],
  }
}

export { PARTICIPANT as notificationPersistenceParticipant }
