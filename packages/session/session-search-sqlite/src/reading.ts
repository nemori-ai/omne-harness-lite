import { existsSync } from 'node:fs'
import {
  createJudges,
  type GramPlan,
  type IndexDocument,
  type JudgeSpec,
  type Verdict,
} from '@omne-harness/session-search'
import { buildingOf, directoryOf, fileOf, pointerOf } from './files.ts'
import type { Handle, Handles } from './handles.ts'
import { closestRows, type StoreClosest, type StoreClosestRequest } from './closest.ts'
import { ALL, matchOf, type Vocabulary } from './match.ts'
import { LAYOUT, SERIALS, dayOf, docOf } from './numbers.ts'
import { standingOf, type BegunUnder, type Found, type Standing } from './standing.ts'

export type ReadContext = Readonly<{
  root: string
  extraction: number
  vocabularyLimit: number
  now: BegunUnder
  handles: Handles
}>

export type StoreState =
  | Exclude<Standing, { kind: 'rebuilding' }>
  | (Extract<Standing, { kind: 'rebuilding' }> & Readonly<{ indexed: number; total: number }>)

export type StoreFailure = 'generation-gone' | 'unavailable'
export type StoreStamp = Readonly<{ sessions: number; total: string }>
export type StoreCandidates = Readonly<{
  stamp: StoreStamp
  covered: readonly Readonly<{ session: string; through: string; at: number }>[] | null
  rows: readonly Readonly<{
    doc: string
    session: string
    position: string
    revision: string
    match: Verdict
  }>[]
  examined: number
  end: string | null
}>
export type StoreCandidateRequest = Readonly<{
  tenant: string
  generation: number
  plan: GramPlan
  spec: JudgeSpec
  sessions: readonly string[] | null
  window: Readonly<{ from: number | null; to: number | null }>
  before: string | null
  limit: number
  known: StoreStamp | null
}>
/** Testing only: called between the two reads of a candidate query. */
export type CandidateFaults = Readonly<{ betweenReads?: () => void }>

const FOREVER = 1n << 62n

function currentOf(context: ReadContext, directory: string): Found {
  const pointer = pointerOf(directory)
  if (pointer === null) return { kind: 'none' }
  const { generation } = pointer
  const file = fileOf(directory, generation)
  const unreadable = (diagnostic: string): Found => ({ kind: 'unreadable', diagnostic })
  try {
    if (!existsSync(file)) return unreadable('the index file is missing')
    const rows = context.handles.prepared(file, 'SELECT key, value FROM meta').all()
    const meta = new Map(rows.map(row => [String(row['key']), Number(row['value'])]))
    const [layout, extraction] = [meta.get('layout'), meta.get('extraction')]
    if (layout === undefined || extraction === undefined)
      return unreadable('the index file does not say how it was written')
    const sound = layout === LAYOUT && extraction === context.extraction
    return sound ? { kind: 'sound', generation } : { kind: 'outdated' }
  } catch (cause) {
    context.handles.release(file)
    return unreadable(`the index cannot be opened: ${String(cause)}`)
  }
}

export function stateOf(context: ReadContext, tenant: string): StoreState {
  const directory = directoryOf(context.root, tenant)
  const building = buildingOf(directory, context.now)
  const standing = standingOf(currentOf(context, directory), building?.generation ?? null)
  if (standing.kind !== 'rebuilding') return standing
  try {
    const file = fileOf(directory, standing.building)
    const row = context.handles.prepared(file, 'SELECT count(*) AS n FROM session').get()
    return { ...standing, indexed: Number(row?.['n'] ?? 0), total: building?.total ?? 0 }
  } catch {
    return { kind: 'broken', diagnostic: 'the index being built cannot be opened' }
  }
}

type Scope = readonly number[] | null

const ROW =
  'd.id AS id, d.at AS at, d.position AS position, d.revision AS revision, s.id AS session'
const FROM_DOC = 'doc d JOIN session s ON s.ordinal = d.session'
const INSIDE =
  'd.at >= ? AND d.at <= ? AND (d.at < ? OR (d.at = ? AND d.id < ?)) ORDER BY d.at DESC, d.id DESC LIMIT ?'
const ONE = `SELECT ${ROW} FROM ${FROM_DOC} WHERE d.id = ?`
const WALK = {
  top: 'SELECT id FROM doc WHERE id < ? ORDER BY id DESC LIMIT ?',
  day: `SELECT ${ROW} FROM ${FROM_DOC} WHERE d.id >= ? AND d.id < ? AND ${INSIDE}`,
}
const MATCH = {
  top: 'SELECT rowid AS id FROM grams WHERE grams MATCH ? AND rowid < ? ORDER BY rowid DESC LIMIT ?',
  day: `SELECT ${ROW} FROM grams CROSS JOIN doc d ON d.id = grams.rowid JOIN session s ON s.ordinal = d.session WHERE grams MATCH ? AND grams.rowid >= ? AND grams.rowid < ? AND ${INSIDE}`,
}

type Cells = Readonly<Record<string, unknown>>
const docIn = (row: Cells): string => docOf(row['at'] as bigint, row['id'] as bigint)

type Bounds = Readonly<{ low: bigint; high: bigint; beforeAt: bigint; beforeId: bigint }>

function boundsOf(request: StoreCandidateRequest): Bounds {
  const before = request.before === null ? null : BigInt(request.before)
  const beforeAt = before === null ? FOREVER : before / SERIALS
  const beforeId = before === null ? 0n : dayOf(beforeAt) * SERIALS + (before % SERIALS)
  const low = BigInt(request.window.from ?? 0)
  const high = request.window.to === null ? FOREVER : BigInt(request.window.to)
  return { low, high, beforeAt, beforeId }
}

function inside({ low, high, beforeAt, beforeId }: Bounds, row: Cells): boolean {
  const [at, id] = [row['at'] as bigint, row['id'] as bigint]
  return at >= low && at <= high && (at < beforeAt || (at === beforeAt && id < beforeId))
}

function newestFirst(left: Cells, right: Cells): number {
  const [a, b] = [left['at'] as bigint, right['at'] as bigint]
  if (a !== b) return a > b ? -1 : 1
  return (left['id'] as bigint) > (right['id'] as bigint) ? -1 : 1
}

type Asked = readonly [sql: typeof WALK, narrowed: readonly string[]]

const expanding = ({ handles, vocabularyLimit: limit }: ReadContext, handle: Handle): Vocabulary => ({
  limit,
  expand: prefix =>
    handles
      .statement(handle, 'SELECT term FROM vocab WHERE term >= ? AND term < ? LIMIT ?')
      .all(prefix, `${prefix}\u{10ffff}`, limit + 1)
      .map(row => String(row['term'])),
})

function askedOf(
  context: ReadContext,
  handle: Handle,
  request: StoreCandidateRequest,
  scope: Scope,
): Asked | null {
  const match = matchOf(request.plan, scope, expanding(context, handle))
  if (match === null) return null
  return match === ALL ? [WALK, []] : [MATCH, [match]]
}

// Of the newest row numbers: the day they were cut short in, if any, and the whole days above it.
function cutOf(ids: readonly bigint[], want: number, floor: bigint) {
  const last = ids.at(-1)
  if (last === undefined) return null
  const open = ids.length > want && last >= floor ? last - (last % SERIALS) : null
  const whole = ids.filter(id => id >= floor && (open === null || id >= open + SERIALS))
  return { open, whole }
}

// The plan is asked once for the newest row numbers. Days lie in the order of time, a day's rows
// as written: whole days are ordered here, a day cut short is read in full by itself.
function rowsOf(
  context: ReadContext,
  handle: Handle,
  request: StoreCandidateRequest,
  scope: Scope,
): readonly Cells[] {
  const asked = askedOf(context, handle, request, scope)
  if (asked === null) return []
  const [sql, narrowed] = asked
  const statement = (text: string) => context.handles.statement(handle, text)
  const bounds = boundsOf(request)
  const { low, high, beforeAt, beforeId } = bounds
  const floor = dayOf(low) * SERIALS
  const rows: Cells[] = []
  let ceiling = (dayOf(high < beforeAt ? high : beforeAt) + 1n) * SERIALS
  while (rows.length < request.limit) {
    const want = request.limit - rows.length
    const top = statement(sql.top).all(...narrowed, ceiling, want + 1)
    const cut = cutOf(
      top.map(row => row['id'] as bigint),
      want,
      floor,
    )
    if (cut === null) break
    const found = cut.whole.flatMap((id): Cells[] => {
      const row = statement(ONE).get(id)
      return row !== undefined && inside(bounds, row) ? [row] : []
    })
    rows.push(...found.sort(newestFirst))
    const { open } = cut
    if (open === null) break
    const left = request.limit - rows.length
    const args = [...narrowed, open, open + SERIALS, low, high, beforeAt, beforeAt, beforeId, left]
    if (left > 0) rows.push(...statement(sql.day).all(...args))
    ceiling = open
  }
  return rows
}

const judgeOf = createJudges()

function judged(
  { handles }: ReadContext,
  handle: Handle,
  { spec, limit }: StoreCandidateRequest,
  rows: readonly Cells[],
): Pick<StoreCandidates, 'rows' | 'examined' | 'end'> {
  const judge = judgeOf(spec)
  const text = handles.statement(handle, 'SELECT document FROM text WHERE id = ?')
  const matched = rows.flatMap(row => {
    const held = text.get(row['id'] as bigint)?.['document']
    const match = judge(JSON.parse(String(held)) as IndexDocument)
    if (match === null) return []
    const [session, position, revision] = [row['session'], row['position'], row['revision']].map(
      String,
    ) as [string, string, string]
    return [{ doc: docIn(row), session, position, revision, match }]
  })
  const end = rows.length < limit ? null : docIn(rows.at(-1)!)
  return { rows: matched, examined: rows.length, end }
}

type CoverRow = NonNullable<StoreCandidates['covered']>[number]

const coversIn = (handles: Handles, handle: Handle): CoverRow[] =>
  handles
    .statement(handle, 'SELECT id, covered, last_at FROM session')
    .all()
    .map(row => ({
      session: String(row['id']),
      through: String(row['covered']),
      at: Number(row['last_at']),
    }))

export function coversOf(
  context: ReadContext,
  tenant: string,
  generation: number,
): readonly CoverRow[] | StoreFailure {
  const directory = directoryOf(context.root, tenant)
  const known = [pointerOf(directory)?.generation, buildingOf(directory, context.now)?.generation]
  if (!known.includes(generation)) return 'generation-gone'
  try {
    const handle = context.handles.handleOf(fileOf(directory, generation))
    return coversIn(context.handles, handle)
  } catch {
    return 'unavailable'
  }
}

// The cover first, the rows after, in one read transaction: a row is never read without the cover
// that vouches for it.
function coverIn(
  { handles }: ReadContext,
  handle: Handle,
  known: StoreStamp | null,
): Pick<StoreCandidates, 'stamp' | 'covered'> {
  const sum = handles
    .statement(handle, 'SELECT count(*) AS n, coalesce(sum(covered), 0) AS total FROM session')
    .get()!
  const stamp = { sessions: Number(sum['n']), total: String(sum['total']) }
  const stands = known?.sessions === stamp.sessions && known.total === stamp.total
  return { stamp, covered: stands ? null : coversIn(handles, handle) }
}

/** The ordinals of sessions; one the index has not met has no rows. */
function scopeIn({ handles }: ReadContext, handle: Handle, sessions: readonly string[] | null) {
  const ordinal = handles.statement(handle, 'SELECT ordinal FROM session WHERE id = ?')
  return (
    sessions?.flatMap(session => {
      const found = ordinal.get(session)
      return found === undefined ? [] : [Number(found['ordinal'])]
    }) ?? null
  )
}

function readCandidates(
  context: ReadContext,
  handle: Handle,
  request: StoreCandidateRequest,
  faults: CandidateFaults,
): StoreCandidates {
  const cover = coverIn(context, handle, request.known)
  const scope = scopeIn(context, handle, request.sessions)
  faults.betweenReads?.()
  const rows = rowsOf(context, handle, request, scope)
  return { ...cover, ...judged(context, handle, request, rows) }
}

/** One read of a generation in one transaction. */
function reading<T>(
  context: ReadContext,
  request: Readonly<{ tenant: string; generation: number }>,
  read: (handle: Handle) => T,
): T | StoreFailure {
  const directory = directoryOf(context.root, request.tenant)
  const file = fileOf(directory, request.generation)
  if (pointerOf(directory)?.generation !== request.generation) {
    context.handles.release(file)
    return 'generation-gone'
  }
  let handle: Handle
  try {
    handle = context.handles.handleOf(file)
    handle.db.exec('BEGIN')
  } catch {
    context.handles.release(file)
    return 'unavailable'
  }
  try {
    return read(handle)
  } catch {
    return 'unavailable'
  } finally {
    handle.db.exec('COMMIT')
  }
}

export const candidatesOf = (
  context: ReadContext,
  request: StoreCandidateRequest,
  faults: CandidateFaults = {},
): StoreCandidates | StoreFailure =>
  reading(context, request, handle => readCandidates(context, handle, request, faults))

export const closestOf = (
  context: ReadContext,
  request: StoreClosestRequest,
  faults: CandidateFaults = {},
): StoreClosest | StoreFailure =>
  reading(context, request, handle => {
    const cover = coverIn(context, handle, request.known)
    const scope = scopeIn(context, handle, request.sessions)
    faults.betweenReads?.()
    const expand = expanding(context, handle)
    return { ...cover, ...closestRows(context.handles, handle, request, scope, expand) }
  })
