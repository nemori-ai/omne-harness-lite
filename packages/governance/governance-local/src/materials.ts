import {
  GOVERNANCE_SELECTED_DEFINITION,
  governanceSelectedDefinitionFact,
} from './selected-definition-projection.ts'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { GOVERNANCE_MIGRATION, GOVERNANCE_OWNER, GOVERNANCE_TABLES } from './migration.ts'
import { GOVERNANCE_LEASE_MIGRATION } from './lease-migration.ts'
import {
  ACTIVATION_PLAN,
  ADOPTION_CURRENT,
  METADATA_PLANNER,
  MUTATION_PLANNER,
  ADOPTION_PLANNER,
  ACTIVATION_PROTOCOL,
} from './activation-schema.ts'
import { OPERATION_HANDLER } from './operation-read.ts'
import { STAGE_HANDLER } from './sql-stage-read.ts'
import { RECOVERY_HANDLER } from './recovery-read.ts'
import { RELEASE_HANDLER, RELEASE_PAGE } from './release-read.ts'
import { CATALOG_CURRENT, CATALOG_SNAPSHOT } from './catalog-schema.ts'
import { SCOPE_HANDLER } from './scope.ts'
import { OPERATION_REFERENCE_HANDLER } from './operation-reference-read.ts'
import {
  GOVERNANCE_TARGET_PROJECTION,
  governanceTargetProjectionFact,
} from './target-projection.ts'
import { CONTRIBUTION_HANDLER, CONTRIBUTION_READ_LIMIT } from './contribution-read.ts'
import {
  GOVERNANCE_DEFINITION_PROJECTION,
  governanceDefinitionProjectionFact,
} from './definition-projection.ts'

function migrations(): SqlMaterialCatalog['migrations'] {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const described = (file: string) => {
    const url = new URL(`./${file}.${extension}`, import.meta.url)
    const checksum = createHash('sha256').update(readFileSync(url)).digest('hex')
    return { moduleUrl: url.href, checksum }
  }
  return [
    { ...GOVERNANCE_MIGRATION, ...described('migration'), requires: [] },
    {
      ...GOVERNANCE_LEASE_MIGRATION,
      ...described('lease-migration'),
      requires: [GOVERNANCE_MIGRATION],
    },
  ]
}

export function governanceRecoveryReadMaterials(): SqlMaterialCatalog['readHandlers'] {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const url = new URL(`./recovery-read.${extension}`, import.meta.url)
  return [
    {
      ...RECOVERY_HANDLER,
      moduleUrl: url.href,
      codeDigest: createHash('sha256').update(readFileSync(url)).digest('hex'),
      ordering: 'domain-serial',
      readTables: ['gc_scope', 'gc_operation'],
      requiresMigrations: [GOVERNANCE_MIGRATION],
      maxOutputBytes: 256 * 1024,
      maxRowsRead: 66,
    },
  ]
}

function participantFile(name: string) {
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const url = new URL(`./${name}.${extension}`, import.meta.url)
  return {
    moduleUrl: url.href,
    codeDigest: createHash('sha256').update(readFileSync(url)).digest('hex'),
  }
}
export function governanceSqlMaterials(): Pick<
  SqlMaterialCatalog,
  'participants' | 'migrations' | 'readHandlers'
> {
  const planners = [
    { participant: METADATA_PLANNER, file: 'metadata-plan', readTables: [], requiresFacts: [] },
    {
      participant: MUTATION_PLANNER,
      file: 'mutation-plan',
      readTables: ['gc_operation'],
      requiresFacts: [],
    },
    {
      participant: ADOPTION_PLANNER,
      file: 'adoption-plan-participant',
      readTables: ['gc_operation'],
      requiresFacts: [ADOPTION_CURRENT],
    },
  ]
  return {
    migrations: migrations(),
    readHandlers: [
      ...governanceRecoveryReadMaterials(),
      {
        ...SCOPE_HANDLER,
        ...participantFile('scope'),
        ordering: 'domain-serial',
        readTables: ['gc_scope'],
        requiresMigrations: [GOVERNANCE_MIGRATION],
        maxOutputBytes: 8 * 1024,
        maxRowsRead: 1,
      },
      {
        ...OPERATION_REFERENCE_HANDLER,
        ...participantFile('operation-reference-read'),
        ordering: 'domain-serial',
        readTables: ['gc_operation'],
        requiresMigrations: [GOVERNANCE_MIGRATION],
        maxOutputBytes: 3 * 1024 * 1024,
        maxRowsRead: 1,
      },
      {
        ...CONTRIBUTION_HANDLER,
        ...participantFile('contribution-read'),
        ordering: 'domain-serial',
        readTables: ['gc_contribution', 'gc_scope'],
        requiresMigrations: [GOVERNANCE_MIGRATION],
        maxOutputBytes: 512 * 1024,
        maxRowsRead: CONTRIBUTION_READ_LIMIT + 1,
      },
      {
        ...OPERATION_HANDLER,
        ...participantFile('operation-read'),
        ordering: 'domain-serial',
        readTables: ['gc_operation'],
        requiresMigrations: [GOVERNANCE_MIGRATION],
        maxOutputBytes: 3 * 1024 * 1024,
        maxRowsRead: 3,
      },
      {
        ...STAGE_HANDLER,
        ...participantFile('sql-stage-read'),
        ordering: 'domain-serial',
        readTables: ['gc_operation', 'gc_sql_stage'],
        requiresMigrations: [GOVERNANCE_MIGRATION],
        maxOutputBytes: 4 * 1024 * 1024 + 1024,
        maxRowsRead: 4,
      },
      {
        ...RELEASE_HANDLER,
        ...participantFile('release-read'),
        ordering: 'domain-serial',
        readTables: ['gc_operation'],
        requiresMigrations: [GOVERNANCE_MIGRATION],
        maxOutputBytes: 256 * 1024,
        maxRowsRead: RELEASE_PAGE + 1,
      },
    ],
    participants: [
      {
        ...GOVERNANCE_TARGET_PROJECTION,
        ...participantFile('target-projection-participant'),
        ownedTables: [],
        readTables: ['gc_scope', 'gc_contribution', 'gc_definition', 'gc_selected_target'],
        requiresFacts: [],
        providesFacts: [governanceTargetProjectionFact],
        allowedFunctions: [],
        grouping: 'groupable',
      },
      {
        ...GOVERNANCE_SELECTED_DEFINITION,
        ...participantFile('selected-definition-participant'),
        ownedTables: [],
        readTables: ['gc_scope', 'gc_contribution', 'gc_definition', 'gc_selected_definition'],
        requiresFacts: [],
        providesFacts: [governanceSelectedDefinitionFact],
        allowedFunctions: [],
        grouping: 'groupable',
      },
      {
        ...GOVERNANCE_DEFINITION_PROJECTION,
        ...participantFile('definition-projection-participant'),
        ownedTables: [],
        readTables: ['gc_scope', 'gc_contribution', 'gc_definition'],
        requiresFacts: [],
        providesFacts: [governanceDefinitionProjectionFact],
        allowedFunctions: [],
        grouping: 'groupable',
      },
      {
        ...CATALOG_SNAPSHOT,
        ...participantFile('catalog-snapshot'),
        ownedTables: [],
        readTables: [
          'gc_scope',
          'gc_contribution',
          'gc_definition',
          'gc_member',
          'gc_selected_target',
        ],
        requiresFacts: [CATALOG_CURRENT],
        providesFacts: [],
        allowedFunctions: [],
        grouping: 'groupable',
      },
      {
        participant: GOVERNANCE_OWNER,
        protocol: ACTIVATION_PROTOCOL,
        ...participantFile('activation'),
        ownedTables: GOVERNANCE_TABLES,
        readTables: [],
        requiresFacts: [ACTIVATION_PLAN],
        providesFacts: [],
        allowedFunctions: [],
        grouping: 'groupable',
      },
      ...planners.map(planner => ({
        participant: planner.participant,
        protocol: ACTIVATION_PLAN.protocol,
        ...participantFile(planner.file),
        ownedTables: [],
        readTables: planner.readTables,
        requiresFacts: planner.requiresFacts,
        providesFacts: [ACTIVATION_PLAN],
        allowedFunctions: [],
        grouping: 'groupable' as const,
      })),
    ],
  }
}
