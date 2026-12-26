import type { ListedWorkspace } from '@omne-harness/session-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import {
  indexOf,
  ITEM_COLUMN_NAMES,
  listedOf,
  referenceOf,
  selectsOf,
  someUnknown,
  standingClauses,
  standingOfRow,
  type Clause,
  type StandingQuery,
} from './list-standing.ts'
import { LISTED_WORKSPACE_ROWS } from './schema.ts'
import { handler, rowsOf, text, type Executor, type Row } from './support.ts'

type Reference = Parameters<typeof standingClauses>[1]
type Key = Readonly<{ at: string | null; session: string; pinned?: string }>
type Input = StandingQuery &
  Readonly<{
    tenant: string
    after: Key | null
    limit: number
    lifecycle?: string
    titleContains?: string
    withWorkspaces?: boolean
    pinnedFirst?: true
  }>

const COLUMNS = `session, created_at, last_activity_at, lifecycle, title, pinned_at, background_calls, ${ITEM_COLUMN_NAMES.join(', ')}`
const nullable = (cell: Row[string] | undefined): string | null =>
  cell === null || cell === undefined ? null : text(cell)
const optionalText = (value: unknown): boolean => value === undefined || typeof value === 'string'

function valid(input: Input): boolean {
  return (
    typeof input.tenant === 'string' &&
    input.tenant !== '' &&
    Number.isInteger(input.limit) &&
    input.limit >= 1 &&
    input.limit <= 1000 &&
    optionalText(input.lifecycle) &&
    optionalText(input.titleContains) &&
    (input.pinnedFirst === undefined || input.pinnedFirst === true)
  )
}

// Newest activity first; the sessions without an activity time come last, by their identity.
function byActivity(after: Key | null): readonly Clause[] {
  const timed = 'last_activity_at IS NOT NULL ORDER BY last_activity_at DESC, session'
  const untimed = 'last_activity_at IS NULL AND session > ? ORDER BY session'
  if (after === null)
    return [
      [timed, []],
      [untimed, ['']],
    ]
  if (after.at === null) return [[untimed, [after.session]]]
  return [
    ['last_activity_at = ? AND session > ? ORDER BY session', [after.at, after.session]],
    ['last_activity_at < ? ORDER BY last_activity_at DESC, session', [after.at]],
    [untimed, ['']],
  ]
}

// The pinned ones before the rest, the last pinned first; the rest as ever.
function pinnedFirst(after: Key | null): readonly Clause[] {
  const rest = (from: Key | null): readonly Clause[] =>
    byActivity(from).map(([clause, values]) => [`pinned_at IS NULL AND ${clause}`, values])
  if (after === null)
    return [['pinned_at IS NOT NULL ORDER BY pinned_at DESC, session', []], ...rest(null)]
  if (after.pinned === undefined) return rest(after)
  return [
    ['pinned_at = ? AND session > ? ORDER BY session', [after.pinned, after.session]],
    ['pinned_at < ? ORDER BY pinned_at DESC, session', [after.pinned]],
    ...rest(null),
  ]
}

function own(input: Pick<Input, 'lifecycle' | 'titleContains'>): readonly Clause[] {
  return [
    input.lifecycle === undefined
      ? ["lifecycle <> 'archived'", []]
      : ['lifecycle = ?', [input.lifecycle]],
    ...(input.titleContains === undefined
      ? []
      : [["INSTR(COALESCE(title, ''), ?) > 0", [input.titleContains]] as const]),
  ]
}

/** One statement a segment, each ordered as its segment says; the caller appends the row limit. */
export function listStatements(
  input: Pick<Input, 'tenant' | 'after' | 'pinnedFirst'>,
  filters: readonly Clause[],
  index?: string,
): readonly (readonly [string, readonly SqlValue[]])[] {
  const from = `sl_session_list${index === undefined ? '' : ` INDEXED BY ${index}`}`
  const where = filters.map(([clause]) => clause).join(' AND ')
  const params: readonly SqlValue[] = filters.flatMap(([, values]) => values)
  const segments = input.pinnedFirst === true ? pinnedFirst : byActivity
  return segments(input.after).map(([segment, values]) => [
    `SELECT ${COLUMNS} FROM ${from} WHERE tenant = ? AND ${where} AND ${segment} LIMIT ?`,
    [input.tenant, ...params, ...values],
  ])
}

function page(
  port: Executor,
  input: Input,
  reference: Parameters<typeof standingClauses>[1],
): Row[] {
  const filters = listFilters(input, reference)
  const index = indexOf(input.filter ?? {}, reference)
  const rows: Row[] = []
  for (const [sql, params] of listStatements(input, filters, index)) {
    const left = input.limit + 1 - rows.length
    if (left === 0) break
    rows.push(...rowsOf(port, sql, [...params, BigInt(left)]))
  }
  return rows
}

/** The clauses of one listing of the sessions not archived. */
export function listFilters(
  input: Omit<Input, 'tenant' | 'after' | 'limit'>,
  reference: Reference,
): readonly Clause[] {
  return [...own(input), ...standingClauses(input.filter ?? {}, reference)]
}

type Used = Readonly<{ workspaces: readonly ListedWorkspace[]; moreWorkspaces?: true }>

/** The sessions of one listing, whatever workspace it is narrowed to. */
function anyWorkspace(input: Input, reference: Reference): readonly Clause[] {
  const { workspace: _any, ...filter } = input.filter ?? {}
  return listFilters({ ...input, filter }, reference)
}

/** The workspaces the sessions of one listing have attached, the last used first, each by the name its latest session gives it. */
function workspacesOf(
  port: Executor,
  tenant: string,
  filters: readonly Clause[],
  unknown: boolean,
): Used {
  const rows = rowsOf(
    port,
    `SELECT attached FROM sl_session_list
      WHERE tenant = ? AND attached <> '[]' AND ${filters.map(([clause]) => clause).join(' AND ')}
      GROUP BY attached ORDER BY MAX(COALESCE(last_activity_at, '')) DESC, attached LIMIT ?`,
    [tenant, ...filters.flatMap(([, values]) => values), BigInt(LISTED_WORKSPACE_ROWS + 1)],
  )
  const names = new Map<string, string | null>()
  for (const { workspace, name } of rows
    .slice(0, LISTED_WORKSPACE_ROWS)
    .flatMap(row => listedOf(row) ?? []))
    names.set(workspace, names.get(workspace) ?? name)
  const workspaces = Array.from(names, ([workspace, name]) => ({ workspace, name }))
  const more = unknown || rows.length > LISTED_WORKSPACE_ROWS
  return { workspaces, ...(more ? { moreWorkspaces: true } : {}) }
}

export default handler('session.list', (raw, port) => {
  const input = raw as unknown as Input
  if (!valid(input)) throw new Error('invalid input')
  const reference =
    input.reference === undefined
      ? null
      : referenceOf(port, input.tenant, input.reference, input.earlier)
  if (input.reference !== undefined && reference === null) return { reference: 'absent' }
  const rows = page(port, input, reference)
  const shown = rows.slice(0, input.limit)
  const selects = selectsOf(port, input.tenant, input.filter, shown)
  const items = shown.map(row => ({
    session: text(row['session']),
    createdAt: nullable(row['created_at']),
    lastActivityAt: nullable(row['last_activity_at']),
    lifecycle: text(row['lifecycle']),
    title: nullable(row['title']),
    ...(row['pinned_at'] === null ? {} : { pinned: true as const }),
    backgroundCalls: Number(row['background_calls']),
    archivedAt: null,
    archivedBy: null,
    ...selects(row),
    ...standingOfRow(row, reference),
  }))
  const last = shown.at(-1)
  const next =
    rows.length > input.limit && last !== undefined
      ? {
          at: nullable(last['last_activity_at']),
          session: text(last['session']),
          ...(input.pinnedFirst === true && last['pinned_at'] !== null
            ? { pinned: text(last['pinned_at']) }
            : {}),
        }
      : null
  const all = anyWorkspace(input, reference)
  const narrowed = input.filter?.workspace !== undefined
  const told = input.withWorkspaces === true
  const unknown = (narrowed || told) && someUnknown(port, 'sl_session_list', input.tenant, all)
  return {
    items,
    next,
    completeness: narrowed && unknown ? 'partial' : 'complete',
    ...(told ? workspacesOf(port, input.tenant, all, unknown) : {}),
  }
})
