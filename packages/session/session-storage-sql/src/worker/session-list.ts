import {
  standingOf,
  type HistoryEntry,
  type SessionCreation,
  type SessionTree,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import { encodeValue, decodeValue, plainOf } from '../codec.ts'
import {
  SessionDirectoryExpectedSchema,
  type SessionDirectoryOperation,
} from '../session-projection.ts'
import { oneRow, text, type Executor } from './support.ts'

export const SESSION_LIST_VERSION = 1n
const VERSION = SESSION_LIST_VERSION
const TITLE_CHARACTERS = 80

const ACTIVITY_KINDS: ReadonlySet<string> = new Set(['intake.routed', 'run.terminal'])

function titleText(value: string): string | null {
  const collapsed = value.replace(/\s+/gu, ' ').trim()
  return collapsed === '' ? null : Array.from(collapsed).slice(0, TITLE_CHARACTERS).join('')
}

export function titleOf(entries: Iterable<HistoryEntry>): string | null {
  for (const entry of entries) {
    if (entry.kind !== 'message.user') continue
    const message = (plainOf(entry.payload) as { message?: { blocks?: unknown } } | null)?.message
    const blocks = Array.isArray(message?.blocks) ? (message.blocks as unknown[]) : []
    for (const block of blocks) {
      const { kind, text } = (block ?? {}) as { kind?: unknown; text?: unknown }
      if (kind !== 'text' || typeof text !== 'string') continue
      const title = titleText(text)
      if (title !== null) return title
    }
  }
  return null
}

const nullable = (cell: unknown): string | null =>
  cell === null || cell === undefined ? null : String(cell)

// How this commit archived the session: the idle rule asks for an auto-archive, an archive that names a parent follows it, a person archives.
export function howArchived(entries: readonly HistoryEntry[]): 'person' | 'auto' | 'parent' {
  type Intent = { kind?: unknown; value?: { kind?: unknown; cascade?: unknown } }
  const intents = entries
    .filter(entry => entry.kind === 'control.requested')
    .map(entry => (plainOf(entry.payload) as { progress?: { intent?: Intent } }).progress?.intent)
  if (intents.some(intent => intent?.kind === 'auto-archive')) return 'auto'
  const follows = (intent: Intent | undefined): boolean =>
    intent?.value?.kind === 'archive' && intent.value.cascade !== undefined
  return intents.some(follows) ? 'parent' : 'person'
}

// The archive row moves with the lifecycle: written by the commit that archives, gone on unarchive.
function archiveOps(
  scope: Readonly<{ tenant: string; session: string }>,
  change: Readonly<{
    previous: Pick<WorkSnapshot, 'lifecycle'> | null
    snapshot: Pick<WorkSnapshot, 'lifecycle'>
    at: string | null
  }>,
  entries: readonly HistoryEntry[],
): readonly SessionDirectoryOperation[] {
  const { tenant, session } = scope
  const was = change.previous?.lifecycle === 'archived'
  const is = change.snapshot.lifecycle === 'archived'
  if (was && !is) return [{ kind: 'archive-remove', tenant, session }]
  if (was || !is) return []
  return [
    {
      kind: 'archive',
      row: { tenant, session, archived_at: change.at, archived_by: howArchived(entries) },
    },
  ]
}

type Standing = Pick<WorkSnapshot, 'relation' | 'attendance' | 'tree'>
/** What a creation entry says of the standing of its session, as the migration reads it. */
export type CreatedStanding = Readonly<{
  creation: Pick<SessionCreation, 'relation' | 'attendance' | 'definition'>
  tree?: SessionTree
}>

/** The standing columns of one list row, in the order of the schema. */
export function standingColumns(
  session: string,
  standing: Standing,
  definition: string,
): readonly SqlValue[] {
  const { relation, attendance, tree } = standingOf({ session, ...standing } as WorkSnapshot)
  return [
    relation.kind,
    relation.kind === 'child' ? relation.parent : null,
    relation.kind === 'handoff' ? relation.origin : null,
    tree.root,
    BigInt(tree.depth),
    attendance,
    definition,
  ]
}

type Carried = Readonly<{
  pending: readonly string[]
  scopes: readonly Readonly<{ scope: string; generation: string }>[]
}>

const EMPTY_CARRIED: Carried = { pending: [], scopes: [] }

/** The pending reasons and scopes the previous commit left in the cache, for a commit that keeps them. */
function carriedExpectation(state: unknown): Carried {
  if (state === null || state === undefined) return EMPTY_CARRIED
  try {
    const parsed = SessionDirectoryExpectedSchema.safeParse(
      decodeValue(JSON.parse(String(state)) as never),
    )
    return parsed.success ? parsed.data : EMPTY_CARRIED
  } catch {
    return EMPTY_CARRIED
  }
}

/** The standing is read only from the snapshot of the commit that creates the session. */
type Listed = Pick<WorkSnapshot, 'lifecycle'> & Partial<Pick<WorkSnapshot, 'definition'>> & Standing

/**
 * The commit time lands here; the tenant domain's directory row is computed from this commit and
 * carried out as a projection, never written inside the session commit. What a later commit needs
 * from earlier ones — the created time, the carried title, the standing definition — waits in the
 * session's own cache.
 */
export function planSessionDirectory(
  port: Executor,
  batch: Readonly<{
    tenant: string
    session: string
    seq: bigint
    at: string | null
    previous: Pick<WorkSnapshot, 'lifecycle'> | null
    snapshot: Listed
    entries: readonly HistoryEntry[]
    // Left out by commits that cannot change them (compaction); the carried expectation then stands.
    pending?: readonly string[]
    scopes?: readonly Readonly<{ scope: string; generation: string }>[]
  }>,
): readonly SessionDirectoryOperation[] {
  const { tenant, session, seq, at, previous, snapshot, entries } = batch
  port.execute('INSERT INTO sl_commit_time (tenant, session, commit_seq, at) VALUES (?, ?, ?, ?)', [
    tenant,
    session,
    seq,
    at,
  ])
  const row = oneRow(
    port,
    'SELECT created_at, last_activity_at, title, definition, state FROM sl_directory_cache WHERE tenant = ? AND session = ? LIMIT 1',
    [tenant, session],
  )
  const active = previous === null || entries.some(entry => ACTIVITY_KINDS.has(entry.kind))
  const lastActivityAt = active ? at : nullable(row?.['last_activity_at'] ?? null)
  const title = nullable(row?.['title'] ?? null) ?? titleOf(entries)
  const created = row === undefined ? (previous === null ? at : null) : nullable(row['created_at'])
  const definition = snapshot.definition?.name ?? (row === undefined ? '' : text(row['definition']))
  port.execute(
    'INSERT OR REPLACE INTO sl_directory_cache (tenant, session, created_at, last_activity_at, title, definition) VALUES (?, ?, ?, ?, ?, ?)',
    [tenant, session, created, lastActivityAt, title, definition],
  )
  const standing = standingColumns(session, snapshot, definition)
  const [relationKind, parent, origin, root, depth, attendance] = standing
  const directory: SessionDirectoryOperation = {
    kind: 'directory',
    row: {
      tenant,
      session,
      created_at: created,
      last_activity_at: lastActivityAt,
      lifecycle: snapshot.lifecycle,
      title,
      version: Number(VERSION),
      seq: Number(seq),
      relation_kind: String(relationKind),
      parent: nullable(parent),
      origin: nullable(origin),
      root: String(root),
      depth: Number(depth),
      attendance: String(attendance),
      definition,
    },
  }
  const archive = archiveOps({ tenant, session }, { previous, snapshot, at }, entries)
  const carried = carriedExpectation(row?.['state'])
  const expected = encodeValue({
    kind: 'expected',
    directory: directory.row,
    archive: archive.find(op => op.kind === 'archive')?.row ?? null,
    pending: [...(batch.pending ?? carried.pending)],
    scopes: (batch.scopes ?? carried.scopes).map(({ scope, generation }) => ({
      scope,
      generation,
    })),
  })
  port.execute('UPDATE sl_directory_cache SET state = ? WHERE tenant = ? AND session = ?', [
    JSON.stringify(expected),
    tenant,
    session,
  ])
  return [directory, ...archive]
}
