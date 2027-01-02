import type { CopyScriptName } from '@omne-harness/workspace'

export const PARTICIPANT = 'workspace.persistence'
export const PROTOCOL = 'workspace-persistence/1'
export const HANDLER = 'workspace.repository'
export const MIGRATION = { owner: PARTICIPANT, id: 'workspace-1' }
export const TABLES = ['ws_workspaces', 'ws_relations', 'ws_instances', 'ws_operations']
export const SOURCES_MIGRATION = { owner: PARTICIPANT, id: 'workspace-2' }
export const SOURCES_TABLE = 'ws_source_revisions'
export const ADOPTIONS_MIGRATION = { owner: PARTICIPANT, id: 'workspace-3' }
export const READINGS_TABLE = 'ws_source_readings'
export const ADOPTIONS_TABLE = 'ws_source_adoptions'
export const CHANGES_MIGRATION = { owner: PARTICIPANT, id: 'workspace-4' }
export const CHANGES_TABLE = 'ws_file_changes'
export const CHANGE_HEADS_TABLE = 'ws_file_change_heads'
export const COPIES_MIGRATION = { owner: PARTICIPANT, id: 'workspace-5' }
/** One column more: what is told of a copy beside where it stands. */
export const MORE_OF_COPIES_MIGRATION = { owner: PARTICIPANT, id: 'workspace-6' }
/** One column more: how far the rules of the workspace reach for that tenant. It ends with the relation it is a column of. */
export const RULES_REACH_MIGRATION = { owner: PARTICIPANT, id: 'workspace-7' }
export const COPY_TABLES = [
  'ws_copies',
  'ws_landing_sources',
  'ws_landing_works',
  'ws_landings',
  'ws_landing_tellings',
]
export const ALL_TABLES = [
  ...TABLES,
  SOURCES_TABLE,
  READINGS_TABLE,
  ADOPTIONS_TABLE,
  CHANGES_TABLE,
  CHANGE_HEADS_TABLE,
  ...COPY_TABLES,
]

/** Workspaces belong to no single tenant, so their facts live in one domain of the system scope. */
export const DOMAIN = {
  scope: { kind: 'system' as const },
  transactionDomain: 'system.workspace',
}

/** The most rows one statement may return. More is a failure, never a shorter answer. */
export const ROW_LIMIT = 20_000

export type ScriptName =
  | 'register'
  | 'associate'
  | 'dissociate'
  | 'govern'
  | 'set-rules-reach'
  | 'destroy'
  | 'adopt'
  | 'record-change'
  | 'note-unrecorded'
  | CopyScriptName

/** As it is asked for, word for word: an index on an expression serves no other way to write it. */
export const SORTING_NOW =
  "json_extract(record, '$.tangle.sorting.kind') IN ('asked', 'not-sorted')"
export const SORTING_LINE = "json_extract(record, '$.tangle.sorting.line')"
