import {
  relationToReference,
  type DirectoryStanding,
  type ListedWorkspace,
  type RelationToReference,
  type SessionId,
  type SessionListItem,
} from '@omne-harness/session-contract'
import { foldText } from '@omne-harness/session-search/fold'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import { DRB_UNKNOWN } from '../session-projection.ts'
import { TITLED_ROWS } from './schema.ts'
import { big, oneRow, rowsOf, text, type Executor, type Row } from './support.ts'

export const STANDING_COLUMN_NAMES = [
  'relation_kind',
  'parent',
  'origin',
  'root',
  'depth',
  'attendance',
  'definition',
] as const
export const ITEM_COLUMN_NAMES = [...STANDING_COLUMN_NAMES, 'attached', 'selected_drb'] as const
const PLACE = 'session, parent, origin, root, depth'

export type Clause = readonly [string, readonly SqlValue[]]
export type StandingFilter = Readonly<{
  conversations?: boolean
  kind?: string
  parent?: string
  root?: string
  attendance?: string
  definition?: string
  workspace?: string
  drbs?: readonly string[] | 'any'
  toReference?: RelationToReference
}>
export type StandingQuery = Readonly<{
  filter?: StandingFilter
  reference?: string
}>

const nullable = (cell: Row[string] | undefined): SessionId | null =>
  cell === null || cell === undefined ? null : (text(cell) as SessionId)

function placeOf(row: Row): DirectoryStanding {
  return {
    session: text(row['session']) as SessionId,
    parent: nullable(row['parent']),
    origin: nullable(row['origin']),
    root: text(row['root']) as SessionId,
    depth: Number(big(row['depth'])),
  }
}

/** The row of the reference in this tenant, or null: another tenant's session is not found here. */
export function referenceOf(
  port: Executor,
  tenant: string,
  session: string,
): DirectoryStanding | null {
  const row = oneRow(
    port,
    `SELECT ${PLACE} FROM sl_session_list WHERE tenant = ? AND session = ? LIMIT 1`,
    [tenant, session],
  )
  return row === undefined ? null : placeOf(row)
}

type Predicate = (reference: DirectoryStanding, p: string) => Clause

const among = (values: readonly string[]) => `(${values.map(() => '?').join(', ')})`

/** Each value as a predicate over the columns. An end the reference lacks is NULL: `=` then matches nothing. */
const TO_REFERENCE: Readonly<Record<RelationToReference, Predicate>> = {
  self: (ref, p) => [`${p}session = ?`, [ref.session]],
  parent: (ref, p) => [`${p}session = ?`, [ref.parent]],
  child: (ref, p) => [`${p}parent = ?`, [ref.session]],
  sibling: (ref, p) => [`${p}parent = ? AND ${p}session <> ?`, [ref.parent, ref.session]],
  upper: (ref, p) => [
    `${p}root = ? AND ${p}depth < ? AND ${p}session IS NOT ?`,
    [ref.root, BigInt(ref.depth), ref.parent],
  ],
  lower: (ref, p) => [
    `${p}root = ? AND ${p}depth > ? AND ${p}parent IS NOT ?`,
    [ref.root, BigInt(ref.depth), ref.session],
  ],
  rest: (ref, p) => [
    `${p}root = ? AND ${p}depth = ? AND ${p}session <> ? AND ${p}parent IS NOT ?`,
    [ref.root, BigInt(ref.depth), ref.session, ref.parent],
  ],
  'handed-off': (ref, p) => [`${p}root <> ? AND ${p}origin = ?`, [ref.root, ref.session]],
  'handed-from': (ref, p) => [`${p}root <> ? AND ${p}session = ?`, [ref.root, ref.origin]],
  unrelated: (ref, p) => [
    `${p}root <> ? AND ${p}origin IS NOT ? AND ${p}session IS NOT ?`,
    [ref.root, ref.session, ref.origin],
  ],
}

/** The index a filter of several values is told to use: left alone, the order by activity would win and read every session of the tenant. */
export const indexOf = (filter: StandingFilter) =>
  filter.drbs === undefined ? undefined : 'sl_session_list_drb_idx'

const EQUALS = [
  ['kind', 'relation_kind'],
  ['parent', 'parent'],
  ['root', 'root'],
  ['attendance', 'attendance'],
  ['definition', 'definition'],
] as const

export function standingClauses(
  filter: StandingFilter,
  reference: DirectoryStanding | null,
  alias = '',
): readonly Clause[] {
  const clauses: Clause[] = []
  // What a person returns to: a session an agent sent out is reached from the one that sent it.
  if (filter.conversations === true) clauses.push([`${alias}relation_kind <> 'child'`, []])
  for (const [key, column] of EQUALS) {
    const value = filter[key]
    if (value !== undefined) clauses.push([`${alias}${column} = ?`, [value]])
  }
  // The list is JSON this package wrote: inside a name a quote is escaped, so only a member matches.
  if (filter.workspace !== undefined)
    clauses.push([
      `INSTR(${alias}attached, ?) > 0`,
      [`"workspace":${JSON.stringify(filter.workspace)}`],
    ])
  if (filter.drbs === 'any') clauses.push([`${alias}selected_drb > ''`, []])
  else if (filter.drbs !== undefined) {
    const those = [...filter.drbs, DRB_UNKNOWN]
    clauses.push([`${alias}selected_drb IN ${among(those)}`, those])
  }
  if (filter.toReference !== undefined && reference !== null)
    clauses.push(TO_REFERENCE[filter.toReference](reference, alias))
  return clauses
}

/** The sessions whose title of now holds these words, case and width aside, as one clause. */
export function titledClause(
  port: Executor,
  tenant: string,
  words: string | null | undefined,
  alias = '',
): readonly Clause[] {
  const wanted = foldText(words ?? '')
  if (wanted === '') return []
  const rows = rowsOf(
    port,
    'SELECT session, title FROM sl_session_list WHERE tenant = ? AND title IS NOT NULL LIMIT ?',
    [tenant, BigInt(TITLED_ROWS + 1)],
  )
  if (rows.length > TITLED_ROWS) throw new Error('more sessions than a search by title reads')
  const found = rows.filter(row => foldText(text(row['title'])).includes(wanted))
  const names = padded(found.map(row => text(row['session'])))
  return names.length === 0 ? [['0', []]] : [[`${alias}session IN ${among(names)}`, names]]
}

// Each length is a statement of its own to compile and keep: the lengths are few, by repeating the last name.
function padded(names: readonly string[]): readonly string[] {
  let length = 1
  while (length < names.length) length = Math.min(length * 2, TITLED_ROWS)
  return names.length === 0 ? [] : names.concat(Array(length - names.length).fill(names.at(-1)))
}

export const listedOf = (row: Row): readonly ListedWorkspace[] | null =>
  row['attached'] === null
    ? null
    : (JSON.parse(text(row['attached'])) as readonly ListedWorkspace[])

/** Whether one of these sessions has workspaces attached that were not written down: a listing by workspace may then lack it. */
export function someUnknown(
  port: Executor,
  from: string,
  tenant: string,
  filters: readonly Clause[],
  alias = '',
): boolean {
  const where = filters.map(([clause]) => ` AND ${clause}`).join('')
  const params = filters.flatMap(([, values]) => values)
  return (
    oneRow(
      port,
      `SELECT ${alias}session FROM ${from} WHERE ${alias}tenant = ? AND ${alias}attached IS NULL${where} LIMIT 1`,
      [tenant, ...params],
    ) !== undefined
  )
}

const WORKING_REASONS = "('run', 'inputs', 'initialization')"

export function selectsOf(
  port: Executor,
  tenant: string,
  filter: StandingFilter | undefined,
  rows: readonly Row[],
): (row: Row) => Pick<SessionListItem, 'selects'> {
  if (filter?.drbs === undefined || rows.length === 0) return () => ({})
  const sessions = rows.map(row => text(row['session']))
  const working = new Set(
    rowsOf(
      port,
      `SELECT DISTINCT session FROM sl_pending_idx
        WHERE tenant = ? AND reason IN ${WORKING_REASONS} AND session IN ${among(sessions)} LIMIT ?`,
      [tenant, ...sessions, BigInt(rows.length)],
    ).map(row => text(row['session'])),
  )
  return row => {
    const drb = text(row['selected_drb'])
    const isWorking = working.has(text(row['session']))
    return { selects: { drb: drb === DRB_UNKNOWN ? null : drb, working: isWorking } }
  }
}

export function standingOfRow(row: Row, reference: DirectoryStanding | null) {
  const place = placeOf(row)
  const kind = text(row['relation_kind'])
  const workspaces = listedOf(row)
  return {
    relation:
      kind === 'child'
        ? { kind, parent: place.parent }
        : kind === 'handoff'
          ? { kind, origin: place.origin }
          : { kind: 'main' },
    root: place.root,
    depth: place.depth,
    attendance: text(row['attendance']),
    definition: text(row['definition']),
    ...(workspaces === null ? {} : { workspaces }),
    toReference: reference === null ? null : relationToReference(place, reference),
  }
}
