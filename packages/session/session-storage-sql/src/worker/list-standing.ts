import {
  relationToReference,
  type DirectoryStanding,
  type ListedWorkspace,
  type ReferenceStanding,
  type RelationToReference,
  type SessionId,
  type SessionListItem,
} from '@omne-harness/session-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import { DRB_UNKNOWN } from '../session-projection.ts'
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
  earlier?: readonly string[]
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
  earlier: readonly string[] = [],
): ReferenceStanding | null {
  const row = oneRow(
    port,
    `SELECT ${PLACE} FROM sl_session_list WHERE tenant = ? AND session = ? LIMIT 1`,
    [tenant, session],
  )
  return row === undefined ? null : { ...placeOf(row), earlier: earlier as readonly SessionId[] }
}

type Predicate = (reference: ReferenceStanding, p: string) => Clause

const among = (values: readonly string[]) => `(${values.map(() => '?').join(', ')})`
const ownOf = ({ session, earlier = [] }: ReferenceStanding) => [session, ...earlier]
const rootsOf = ({ root, earlier = [] }: ReferenceStanding) => [root, ...earlier]
const within = (column: string, values: readonly SessionId[]) => `${column} IN ${among(values)}`
const noneOf = (column: string, values: readonly SessionId[]) =>
  `(${column} IS NULL OR ${column} NOT IN ${among(values)})`

/** Each value as a predicate over the columns. An end the reference lacks is NULL: `=` then matches nothing. */
const TO_REFERENCE: Readonly<Record<RelationToReference, Predicate>> = {
  self: (ref, p) => [`${p}session = ?`, [ref.session]],
  parent: (ref, p) => [`${p}session = ?`, [ref.parent]],
  child: (ref, p) => [within(`${p}parent`, ownOf(ref)), ownOf(ref)],
  sibling: (ref, p) => [`${p}parent = ? AND ${p}session <> ?`, [ref.parent, ref.session]],
  upper: (ref, p) => [
    `${within(`${p}root`, rootsOf(ref))} AND ${p}depth < ? AND ${p}session IS NOT ?`,
    [...rootsOf(ref), BigInt(ref.depth), ref.parent],
  ],
  lower: (ref, p) => [
    `${within(`${p}root`, rootsOf(ref))} AND ${p}depth > ? AND ${noneOf(`${p}parent`, ownOf(ref))}`,
    [...rootsOf(ref), BigInt(ref.depth), ...ownOf(ref)],
  ],
  rest: (ref, p) => [
    `${within(`${p}root`, rootsOf(ref))} AND ${p}depth = ? AND ${p}session NOT IN ${among(ownOf(ref))} AND (${p}parent IS NULL OR ${p}parent IS NOT ?)`,
    [...rootsOf(ref), BigInt(ref.depth), ...ownOf(ref), ref.parent],
  ],
  'handed-off': (ref, p) => [
    `${p}root NOT IN ${among(rootsOf(ref))} AND ${within(`${p}origin`, ownOf(ref))}`,
    [...rootsOf(ref), ...ownOf(ref)],
  ],
  'handed-from': (ref, p) => [
    `${p}session <> ? AND (${p}session IN ${among(ownOf(ref))} OR (${p}root NOT IN ${among(rootsOf(ref))} AND ${p}session = ?))`,
    [ref.session, ...ownOf(ref), ...rootsOf(ref), ref.origin],
  ],
  unrelated: (ref, p) => [
    `${p}root NOT IN ${among(rootsOf(ref))} AND ${noneOf(`${p}origin`, ownOf(ref))} AND ${p}session IS NOT ?`,
    [...rootsOf(ref), ...ownOf(ref), ref.origin],
  ],
}

const INDEX_OF: Readonly<Partial<Record<RelationToReference, string>>> = {
  child: 'sl_session_list_parent_idx',
  lower: 'sl_session_list_root_idx',
}

/** The index a filter of several values is told to use: left alone, the order by activity would win and read every session of the tenant. */
export function indexOf(filter: StandingFilter, reference: ReferenceStanding | null) {
  if (filter.drbs !== undefined) return 'sl_session_list_drb_idx'
  return (reference?.earlier ?? []).length === 0 || filter.toReference === undefined
    ? undefined
    : INDEX_OF[filter.toReference]
}

const EQUALS = [
  ['kind', 'relation_kind'],
  ['parent', 'parent'],
  ['root', 'root'],
  ['attendance', 'attendance'],
  ['definition', 'definition'],
] as const

export function standingClauses(
  filter: StandingFilter,
  reference: ReferenceStanding | null,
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

export function standingOfRow(row: Row, reference: ReferenceStanding | null) {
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
