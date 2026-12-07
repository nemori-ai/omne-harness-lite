import { rolePaths } from './local/platform-paths.ts'
import type { PluginRow, Role, TreeRow } from './types.ts'

export function rowsOf(row: Pick<TreeRow, 'roles'>): readonly Role[] {
  return row.roles ?? ['worker']
}

/** Exactly the rows a process of this role assembles, in the tree's order. */
export function rowsFor(role: Role, rows: readonly PluginRow[]): PluginRow[] {
  return rows.filter(row => rowsOf(row).includes(role))
}

/** The name a worker holds its units under: its slot's, so the worker that takes the slot next is the same owner. */
export function unitOwnerOf(slot: number): string {
  return `worker-${String(slot + 1)}`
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
  const holder = unitOwnerOf(slot ?? 0)
  const picked: PluginRow[] = []
  for (const row of rows) {
    if (role === 'worker' && row.plugin === 'storageRow') {
      picked.push({
        ...row,
        plugin: 'serviceStorageRow',
        config: {
          socket: storageSocket,
          holder,
          ...(slot === undefined ? {} : { local: row.config, unitPort: unitPortOf(workerSocket) }),
        },
      })
      continue
    }
    if (!rowsOf(row).includes(role)) continue
    if (row.id === 'session-storage' && row.plugin !== 'stubPlugin') {
      const given = row.config as Record<string, unknown> | null
      const directoryService = { socket: storageSocket }
      picked.push({ ...row, config: { ...given, directoryService, ...ownSlot(given, slot) } })
      continue
    }
    if (row.id === 'session-access' && slot !== undefined && slot > 0) {
      picked.push({ ...row, config: withSlotJournal(row.config, slot) })
      continue
    }
    if (row.plugin === 'serverEntryRow')
      picked.push({
        ...row,
        config: {
          ...(row.config as Record<string, unknown> | null),
          listenPath: workerSocket,
          ...(slot === undefined ? {} : { unitOwner: holder }),
        },
      })
    else picked.push(row)
  }
  return picked
}

function unitPortOf(workerSocket: string): Readonly<{ prefix: string; suffix: string }> {
  const at = workerSocket.lastIndexOf('worker-')
  const rest = workerSocket.slice(at).replace(/^worker-\d+/, '')
  return rest === '.sock'
    ? { prefix: workerSocket.slice(0, at), suffix: '.unit' }
    : { prefix: `${workerSocket.slice(0, at)}unit-`, suffix: rest }
}

/** Each worker holds an execution slot of its own, so the model and tool facts of a tenant are one worker's; the first keeps the plain name. */
function ownSlot(config: Record<string, unknown> | null, slot: number | undefined): object {
  if (slot === undefined || slot <= 0) return {}
  const base = typeof config?.['slot'] === 'string' ? config['slot'] : 'local'
  return { slot: `${base}-${String(slot + 1)}` }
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
