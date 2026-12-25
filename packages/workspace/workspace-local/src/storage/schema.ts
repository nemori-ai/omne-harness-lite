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
export const ALL_TABLES = [
  ...TABLES,
  SOURCES_TABLE,
  READINGS_TABLE,
  ADOPTIONS_TABLE,
  CHANGES_TABLE,
  CHANGE_HEADS_TABLE,
]

/** Workspaces belong to no single tenant, so their facts live in one domain of the system scope. */
export const DOMAIN = {
  scope: { kind: 'system' as const },
  transactionDomain: 'system.workspace',
}

/** The most rows one statement may return. More is a failure, never a shorter answer. */
export const ROW_LIMIT = 20_000

export const SCRIPTS = [
  'register',
  'associate',
  'dissociate',
  'govern',
  'destroy',
  'adopt',
  'record-change',
  'note-unrecorded',
] as const
export type ScriptName = (typeof SCRIPTS)[number]
