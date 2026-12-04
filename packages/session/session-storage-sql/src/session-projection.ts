import { z } from 'zod'

// The tenant domain's view of sessions: the directory a person scrolls, the archive, the sessions
// with something to move, and which session owns a scope. Written by one projection commit after
// the session commits it derives from; never inside a session commit.

export const SESSION_DIRECTORY = 'session.directory'
export const SESSION_DIRECTORY_PROTOCOL = '1'
export const SESSION_DIRECTORY_FACT = 'session.directory'
export const SESSION_DIRECTORY_MIGRATION = Object.freeze({
  owner: SESSION_DIRECTORY,
  id: '001-directory',
})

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

// What one session's own domain says the tenant view should hold: the periodic reconcile compares
// it with the tenant domain and writes back whatever a lost projection left behind.
export const SessionDirectoryExpectedSchema = z.strictObject({
  kind: z.literal('expected'),
  directory: DirectoryRow,
  archive: ArchiveRow.nullable(),
  pending: z.array(text).max(32),
  scopes: z.array(z.strictObject({ scope: text, generation: text })).max(256),
})

export type SessionDirectoryExpected = z.output<typeof SessionDirectoryExpectedSchema>

/** The tenant domain's copy of one session's projection rows, as the reconcile reads it back. */
export const SessionDirectoryCurrentSchema = z.strictObject({
  kind: z.literal('current'),
  directory: DirectoryRow.nullable(),
  archive: ArchiveRow.nullable(),
  pending: z.array(text),
  scopes: z.array(z.strictObject({ scope: text, generation: text })),
})

export type SessionDirectoryCurrent = z.output<typeof SessionDirectoryCurrentSchema>

/** The carried text a session commit leaves for the projector, when it changed the directory. */
export const SESSION_DIRECTORY_CARRIED = 'session.directory'
