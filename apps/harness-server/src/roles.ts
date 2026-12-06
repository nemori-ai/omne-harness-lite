import { rolePaths } from './local/platform-paths.ts'
import type { PluginRow, Role, TreeRow } from './types.ts'

/** The roles a row runs in; a row that names none runs in the worker. */
export function rowsOf(row: Pick<TreeRow, 'roles'>): readonly Role[] {
  return row.roles ?? ['worker']
}

/** Exactly the rows a process of this role assembles, in the tree's order. */
export function rowsFor(role: Role, rows: readonly PluginRow[]): PluginRow[] {
  return rows.filter(row => rowsOf(row).includes(role))
}

/** The rows one process of this role assembles, with the seams a role moves: the worker's storage
 *  row and its tenant directory ask the storage service, and its front door listens on its socket. */
export function rowsOfRole(
  role: Role,
  rows: readonly PluginRow[],
  stateRoot: string,
  slot: number | undefined,
): PluginRow[] {
  if (role === 'storage') return rowsFor('storage', rows)
  const workerSocket = rolePaths({ stateRoot, role: 'worker', slot: slot ?? 1 }).socket
  const storageSocket = rolePaths({ stateRoot, role: 'storage' }).socket
  const picked: PluginRow[] = []
  for (const row of rows) {
    if (role === 'worker' && row.plugin === 'storageRow') {
      picked.push({ ...row, plugin: 'serviceStorageRow', config: { socket: storageSocket } })
      continue
    }
    if (!rowsOf(row).includes(role)) continue
    if (row.id === 'session-storage' && row.plugin !== 'stubPlugin') {
      const directoryService = { socket: storageSocket }
      picked.push({ ...row, config: { ...(row.config as object | null), directoryService } })
      continue
    }
    if (row.id === 'session-access' && slot !== undefined && slot > 0) {
      picked.push({ ...row, config: withSlotJournal(row.config, slot) })
      continue
    }
    if (row.plugin === 'serverEntryRow')
      picked.push({
        ...row,
        config: { ...(row.config as Record<string, unknown> | null), listenPath: workerSocket },
      })
    else picked.push(row)
  }
  return picked
}

/** Each worker keeps the requests it accepted in a journal of its own; the first keeps the plain name. */
function withSlotJournal(config: TreeRow['config'], slot: number): TreeRow['config'] {
  const given = config as Record<string, unknown> | null
  const file = given?.['requestJournalFile']
  if (typeof file !== 'string') return config
  const dot = file.lastIndexOf('.')
  const named = `${file.slice(0, dot)}-${String(slot + 1)}${file.slice(dot)}`
  return { ...given, requestJournalFile: named } as TreeRow['config']
}
