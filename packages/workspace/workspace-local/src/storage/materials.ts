import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type {
  MigrationDescriptor,
  ParticipantDescriptor,
  ReadHandlerDescriptor,
} from '@omne-harness/sql-contract'
import {
  ALL_TABLES,
  HANDLER,
  MIGRATION,
  PARTICIPANT,
  PROTOCOL,
  ROW_LIMIT,
  RULES_REACH_MIGRATION,
  SOURCES_MIGRATION,
  ADOPTIONS_MIGRATION,
  CHANGES_MIGRATION,
  COPIES_MIGRATION,
  MORE_OF_COPIES_MIGRATION,
} from './schema.ts'

export type WorkspaceSqlMaterials = Readonly<{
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

/** What an assembly adds to its storage combination so that workspaces can be stored. */
export function workspaceSqlMaterials(): WorkspaceSqlMaterials {
  const participant = file('participant')
  const migration = file('migration')
  const sources = file('migration-sources')
  const adoptions = file('migration-adoptions')
  const changes = file('migration-changes')
  const copies = file('migration-copies')
  const moreOfCopies = file('migration-copies-more')
  const rulesReach = file('migration-rules-reach')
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
        ...SOURCES_MIGRATION,
        moduleUrl: sources.moduleUrl,
        checksum: sources.digest,
        requires: [MIGRATION],
      },
      {
        ...ADOPTIONS_MIGRATION,
        moduleUrl: adoptions.moduleUrl,
        checksum: adoptions.digest,
        requires: [SOURCES_MIGRATION],
      },
      {
        ...CHANGES_MIGRATION,
        moduleUrl: changes.moduleUrl,
        checksum: changes.digest,
        requires: [ADOPTIONS_MIGRATION],
      },
      {
        ...COPIES_MIGRATION,
        moduleUrl: copies.moduleUrl,
        checksum: copies.digest,
        requires: [CHANGES_MIGRATION],
      },
      {
        ...MORE_OF_COPIES_MIGRATION,
        moduleUrl: moreOfCopies.moduleUrl,
        checksum: moreOfCopies.digest,
        requires: [COPIES_MIGRATION],
      },
      {
        ...RULES_REACH_MIGRATION,
        moduleUrl: rulesReach.moduleUrl,
        checksum: rulesReach.digest,
        requires: [MORE_OF_COPIES_MIGRATION],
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
          SOURCES_MIGRATION,
          ADOPTIONS_MIGRATION,
          CHANGES_MIGRATION,
          COPIES_MIGRATION,
          MORE_OF_COPIES_MIGRATION,
          RULES_REACH_MIGRATION,
        ],
        maxRowsRead: 4 * ROW_LIMIT,
        maxOutputBytes: 8 * 1024 * 1024,
      },
    ],
  }
}

export {
  DOMAIN as workspaceStorageDomain,
  PARTICIPANT as workspacePersistenceParticipant,
} from './schema.ts'
