import { z } from 'zod'
import { encodeValue } from './codec.ts'

// The tenant's view of sessions — directory, archive, pending and scopes — written by a projection
// commit after the session commits it derives from, never inside them.

export const SESSION_DIRECTORY = 'session.directory'
export const SESSION_DIRECTORY_PROTOCOL = '1'
export const SESSION_DIRECTORY_FACT = 'session.directory'
export const SESSION_DIRECTORY_MIGRATION = Object.freeze({
  owner: SESSION_DIRECTORY,
  id: '001-directory',
})
export const DIRECTORY_PINNED_MIGRATION = Object.freeze({
  owner: SESSION_DIRECTORY,
  id: '002-directory-pinned',
})
export const DIRECTORY_ATTACHED_MIGRATION = Object.freeze({
  owner: SESSION_DIRECTORY,
  id: '003-attached',
})
export const DIRECTORY_DRB_MIGRATION = Object.freeze({
  owner: SESSION_DIRECTORY,
  id: '004-selected-drb',
})

export const DRB_UNKNOWN = '?'

const text = z.string()
const nullableText = z.string().nullable()

const DirectoryRow = z.strictObject({
  tenant: text,
  session: text,
  created_at: nullableText,
  last_activity_at: nullableText,
  lifecycle: text,
  title: nullableText,
  version: z.number().int(),
  seq: z.number().int(),
  relation_kind: text,
  parent: nullableText,
  origin: nullableText,
  root: text,
  depth: z.number().int(),
  attendance: text,
  definition: text,
  attached: nullableText.default(null),
  selected_drb: text.default(DRB_UNKNOWN),
  pinned_at: nullableText.default(null),
  background_calls: z.number().int().default(0),
})

const ArchiveRow = z.strictObject({
  tenant: text,
  session: text,
  archived_at: nullableText,
  archived_by: nullableText,
})

const PendingRow = z.strictObject({ tenant: text, reason: text, session: text })

const ExecutionRow = z.strictObject({
  tenant: text,
  execution: text,
  session: text,
  run: text,
  position: z.number().int(),
})

export const SessionExecutionRowSchema = ExecutionRow
export type SessionExecutionRow = z.output<typeof ExecutionRow>

const ScopeRow = z.strictObject({
  tenant: text,
  scope: text,
  session: text,
  generation: text,
})

export const SessionDirectoryOperationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('directory'), row: DirectoryRow }),
  z.strictObject({ kind: z.literal('directory-remove'), tenant: text, session: text }),
  z.strictObject({ kind: z.literal('archive'), row: ArchiveRow }),
  z.strictObject({ kind: z.literal('archive-remove'), tenant: text, session: text }),
  z.strictObject({ kind: z.literal('pending'), row: PendingRow }),
  z.strictObject({ kind: z.literal('pending-remove'), row: PendingRow }),
  z.strictObject({ kind: z.literal('execution'), row: ExecutionRow }),
  z.strictObject({ kind: z.literal('scope'), row: ScopeRow }),
  z.strictObject({ kind: z.literal('scope-remove'), row: ScopeRow }),
])

export type SessionDirectoryOperation = z.output<typeof SessionDirectoryOperationSchema>

export const SessionDirectoryFactsSchema = z.strictObject({
  kind: z.literal('projection'),
  ops: z.array(SessionDirectoryOperationSchema).max(64),
})

/** One commit's worth of directory, archive, pending and scope rows, merged from session commits. */
export type SessionDirectoryFacts = z.output<typeof SessionDirectoryFactsSchema>

// What one session's domain says the tenant view should hold, compared by the periodic reconcile.
export const SessionDirectoryExpectedSchema = z.strictObject({
  kind: z.literal('expected'),
  directory: DirectoryRow,
  archive: ArchiveRow.nullable(),
  pending: z.array(text).max(32),
  scopes: z.array(z.strictObject({ scope: text, generation: text })).max(256),
})

export type SessionDirectoryExpected = z.output<typeof SessionDirectoryExpectedSchema>

/** The text a session's domain keeps of its expected tenant view; whoever writes it writes this. */
export function sessionDirectoryExpectedText(
  expected: Pick<SessionDirectoryExpected, 'directory' | 'archive'> &
    Readonly<{
      pending: readonly string[]
      scopes: readonly Readonly<{ scope: string; generation: string }>[]
    }>,
): string {
  return JSON.stringify(
    encodeValue({
      kind: 'expected',
      directory: expected.directory,
      archive: expected.archive,
      pending: [...expected.pending],
      scopes: expected.scopes.map(({ scope, generation }) => ({ scope, generation })),
    }),
  )
}

/** The tenant domain's copy of one session's projection rows, as the reconcile reads it back. */
export const SessionDirectoryCurrentSchema = z.strictObject({
  kind: z.literal('current'),
  directory: DirectoryRow.nullable(),
  archive: ArchiveRow.nullable(),
  pending: z.array(text),
  scopes: z.array(z.strictObject({ scope: text, generation: text })),
  executions: z.array(ExecutionRow).max(256),
})

export type SessionDirectoryCurrent = z.output<typeof SessionDirectoryCurrentSchema>

export const SESSION_DIRECTORY_CARRIED = 'session.directory'
