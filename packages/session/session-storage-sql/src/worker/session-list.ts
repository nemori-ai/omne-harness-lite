import {
  listedWorkspaces,
  selectedResource,
  spokenTitle,
  standingOf,
  type HistoryEntry,
  type SessionCreation,
  type SessionTree,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { Message } from '@omne-harness/message'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import { decodeValue, plainOf } from '../codec.ts'
import {
  DRB_UNKNOWN,
  SessionDirectoryExpectedSchema,
  sessionDirectoryExpectedText,
  type SessionDirectoryOperation,
} from '../session-projection.ts'
import { readPlaceState } from './state-rows.ts'
import { oneRow, text, type Executor } from './support.ts'

export const SESSION_LIST_VERSION = 1n
const VERSION = SESSION_LIST_VERSION
const ACTIVITY_KINDS: ReadonlySet<string> = new Set(['intake.routed', 'run.terminal'])

export function titleOf(entries: Iterable<HistoryEntry>): string | null {
  for (const entry of entries) {
    if (entry.kind === 'session.created') {
      const { creation } = plainOf(entry.payload) as { creation?: { title?: unknown } }
      if (typeof creation?.title === 'string') return creation.title
    }
    if (entry.kind !== 'message.user') continue
    const { message } = plainOf(entry.payload) as { message: Pick<Message, 'blocks'> }
    const title = spokenTitle(message)
    if (title !== null) return title
  }
  return null
}

type Declared = Readonly<{ kind?: unknown; value?: unknown }>

function lastDeclared(entries: Iterable<HistoryEntry>, kind: string): Declared | undefined {
  let last: Declared | undefined
  for (const entry of entries) {
    if (entry.kind !== 'session.declaration-adopted') continue
    const { declaration } = plainOf(entry.payload) as { declaration?: Declared }
    if (declaration?.kind === kind) last = declaration
  }
  return last
}

// The last name these entries give: text, null when they clear it, undefined when they say nothing.
export function namedIn(entries: Iterable<HistoryEntry>): string | null | undefined {
  const last = lastDeclared(entries, 'title')
  if (last === undefined) return undefined
  return typeof last.value === 'string' ? last.value : null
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
export type CreatedStanding = Readonly<{
  creation: Pick<SessionCreation, 'relation' | 'attendance' | 'definition'>
  tree?: SessionTree
}>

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
  directory?: Readonly<{ attached: string | null; selected_drb: string }>
  pending: readonly string[]
  scopes: readonly Readonly<{ scope: string; generation: string }>[]
}>

const EMPTY_CARRIED: Carried = { pending: [], scopes: [] }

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

type Listed = Pick<WorkSnapshot, 'lifecycle' | 'backgroundCalls'> &
  Partial<Pick<WorkSnapshot, 'definition' | 'creation' | 'changes'>> &
  Standing

const openCalls = ({ backgroundCalls = [] }: Listed): number =>
  backgroundCalls.filter(call => call.settled === undefined).length

type CachedRow = ReturnType<typeof oneRow>

function timesOf(
  row: CachedRow,
  batch: Readonly<{
    at: string | null
    previous: Pick<WorkSnapshot, 'lifecycle'> | null
    entries: readonly HistoryEntry[]
  }>,
) {
  const { at, previous, entries } = batch
  const active = previous === null || entries.some(entry => ACTIVITY_KINDS.has(entry.kind))
  const born = previous === null ? at : null
  return {
    lastActivityAt: active ? at : nullable(row?.['last_activity_at'] ?? null),
    created: row === undefined ? born : nullable(row['created_at']),
  }
}

function labelsOf(row: CachedRow, snapshot: Listed, entries: readonly HistoryEntry[]) {
  const kept = row === undefined ? '' : text(row['definition'])
  const given = namedIn(entries)
  return {
    title: nullable(row?.['title'] ?? null) ?? titleOf(entries),
    named: given === undefined ? nullable(row?.['named_title'] ?? null) : given,
    definition: snapshot.definition?.name ?? kept,
  }
}

function pinAlong(entries: readonly HistoryEntry[]): boolean | undefined {
  for (const { kind, payload } of entries) {
    if (kind !== 'session.created' && kind !== 'session.handed-off') continue
    const { creation, carried } = plainOf(payload) as Readonly<
      Record<'creation' | 'carried', { pinned?: true } | undefined>
    >
    if ((creation ?? carried)?.pinned === true) return kind === 'session.created'
  }
  return undefined
}

function attachedText(standing: Pick<WorkSnapshot, 'creation' | 'changes'>): string | null {
  const listed = listedWorkspaces(standing)
  return listed === null ? null : JSON.stringify(listed)
}

function placeColumns(standing: Pick<WorkSnapshot, 'creation' | 'changes'>) {
  const selected = selectedResource(standing)
  return {
    attached: attachedText(standing),
    selected_drb: selected.kind === 'drb' ? selected.drb : '',
  }
}

export function placeInState(port: Executor, tenant: string, session: string) {
  const standing = readPlaceState(port, tenant, session)
  return standing === null ? null : placeColumns(standing)
}

function pinnedOf(row: CachedRow, entries: readonly HistoryEntry[], at: string | null) {
  const last = lastDeclared(entries, 'pinned')
  const pinned = last === undefined ? pinAlong(entries) : last.value === true
  if (pinned === undefined) return nullable(row?.['pinned_at'] ?? null)
  return pinned ? (at ?? '') : null
}

/** The commit time lands here; the tenant's directory row follows as a projection, in its own commit. */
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
  const { creation, changes } = snapshot
  port.execute('INSERT INTO sl_commit_time (tenant, session, commit_seq, at) VALUES (?, ?, ?, ?)', [
    tenant,
    session,
    seq,
    at,
  ])
  const row = oneRow(
    port,
    'SELECT created_at, last_activity_at, title, named_title, definition, pinned_at, state, seq FROM sl_directory_cache WHERE tenant = ? AND session = ? LIMIT 1',
    [tenant, session],
  )
  // A projection that arrives with an older seq must not undo what a newer one wrote (E1).
  if (row !== undefined && Number(row['seq']) >= Number(seq)) return []
  const { created, lastActivityAt } = timesOf(row, batch)
  const { title, named, definition } = labelsOf(row, snapshot, entries)
  const pinned = pinnedOf(row, entries, at)
  port.execute(
    'INSERT OR REPLACE INTO sl_directory_cache (tenant, session, created_at, last_activity_at, title, named_title, definition, pinned_at, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [tenant, session, created, lastActivityAt, title, named, definition, pinned, seq],
  )
  const carried = carriedExpectation(row?.['state'])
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
      title: named ?? title,
      version: Number(VERSION),
      seq: Number(seq),
      relation_kind: String(relationKind),
      parent: nullable(parent),
      origin: nullable(origin),
      root: String(root),
      depth: Number(depth),
      attendance: String(attendance),
      definition,
      ...(creation === undefined
        ? {
            attached: carried.directory?.attached ?? null,
            selected_drb: carried.directory?.selected_drb ?? DRB_UNKNOWN,
          }
        : placeColumns({ creation, ...(changes === undefined ? {} : { changes }) })),
      pinned_at: pinned,
      background_calls: openCalls(snapshot),
    },
  }
  const archive = archiveOps({ tenant, session }, { previous, snapshot, at }, entries)
  const expected = sessionDirectoryExpectedText({
    directory: directory.row,
    archive: archive.find(op => op.kind === 'archive')?.row ?? null,
    pending: batch.pending ?? carried.pending,
    scopes: batch.scopes ?? carried.scopes,
  })
  port.execute('UPDATE sl_directory_cache SET state = ? WHERE tenant = ? AND session = ?', [
    expected,
    tenant,
    session,
  ])
  return [directory, ...archive]
}
