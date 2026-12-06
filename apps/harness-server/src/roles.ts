import type { Role, TreeRow } from './types.ts'

/** The roles a row runs in; a row that names none runs in the worker. */
export function rowsOf(row: Pick<TreeRow, 'roles'>): readonly Role[] {
  return row.roles ?? ['worker']
}

/** Exactly the rows a process of this role assembles, in the tree's order. */
export function rowsFor(role: Role, rows: readonly TreeRow[]): TreeRow[] {
  return rows.filter(row => rowsOf(row).includes(role))
}
