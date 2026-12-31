import { rolePaths } from './local/platform-paths.ts'
import { budgetOf } from './slot-budget.ts'
import type { PluginRow, Role, TreeRow } from './types.ts'
import { workersOf } from './workers.ts'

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

type Seams = Readonly<{
  slot: number | undefined
  holder: string
  workerSocket: string
  storageSocket: string
  distribution: unknown
}>

function serviceStorage(row: PluginRow, seams: Seams): PluginRow {
  const floor = budgetOf(seams.distribution, row.config)?.floor
  const kept = { local: row.config, unitPort: unitPortOf(seams.workerSocket) }
  const limited = floor === undefined ? kept : { ...kept, workerLimit: floor }
  const local = seams.slot === undefined ? {} : limited
  const config = { socket: seams.storageSocket, holder: seams.holder, ...local }
  return { ...row, plugin: 'serviceStorageRow', config }
}

function seamed(row: PluginRow, seams: Seams): PluginRow {
  const { slot } = seams
  const given = row.config as Record<string, unknown> | null
  const workers = workersOf(seams.distribution)
  if (row.plugin === 'workUnitRow') return { ...row, config: { ...given, workers } }
  if (row.id === 'session-storage' && row.plugin !== 'stubPlugin') {
    const directoryService = { socket: seams.storageSocket }
    return { ...row, config: { ...given, directoryService, ...ownSlot(given, slot) } }
  }
  const later = slot ?? 0
  const own = later > 0 ? OWN_PLACES[String(row.id)] : undefined
  if (own !== undefined) return { ...row, config: own(row.config, later) }
  if (row.plugin !== 'serverEntryRow') return row
  const owner = slot === undefined ? {} : { unitOwner: seams.holder }
  return { ...row, config: { ...given, listenPath: seams.workerSocket, ...owner } }
}

/** The rows one process of this role assembles, with the seams a role moves: the worker's storage
 *  row and its tenant directory ask the storage service, and its front door listens on its socket. */
export function rowsOfRole(
  role: Role,
  rows: readonly PluginRow[],
  stateRoot: string,
  slot: number | undefined,
  distribution?: unknown,
): PluginRow[] {
  if (role === 'storage') return rowsFor('storage', rows)
  const seams: Seams = {
    slot,
    holder: unitOwnerOf(slot ?? 0),
    workerSocket: rolePaths({ stateRoot, role: 'worker', slot: slot ?? 1 }).socket,
    storageSocket: rolePaths({ stateRoot, role: 'storage' }).socket,
    distribution,
  }
  return rows.flatMap(row => {
    if (role === 'worker' && row.plugin === 'storageRow') return [serviceStorage(row, seams)]
    return rowsOf(row).includes(role) ? [seamed(row, seams)] : []
  })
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

function withSlotLedgers(config: TreeRow['config'], slot: number): TreeRow['config'] {
  const given = config as Record<string, unknown> | null
  const commands = given?.['commands'] as Record<string, unknown> | undefined
  const directory = commands?.['stateDirectory']
  if (typeof directory !== 'string') return config
  const named = {
    ...commands,
    stateDirectory: `${directory}-${String(slot + 1)}`,
    slotBase: directory,
  }
  return { ...given, commands: named } as TreeRow['config']
}

const withOwnDirectory =
  (key: string) =>
  (config: TreeRow['config'], slot: number): TreeRow['config'] => {
    const given = config as Record<string, unknown> | null
    const directory = given?.[key]
    if (typeof directory !== 'string') return config
    return { ...given, [key]: `${directory}-${String(slot + 1)}` } as TreeRow['config']
  }

const withStagingArea = (config: TreeRow['config'], slot: number): TreeRow['config'] =>
  ({ ...(config as object | null), stagingArea: String(slot + 1) }) as TreeRow['config']

const OWN_PLACES: Readonly<
  Record<string, (config: TreeRow['config'], slot: number) => TreeRow['config']>
> = {
  'session-access': withSlotJournal,
  'tenant-assets': withStagingArea,
  'loop-extension': withSlotLedgers,
  'execution-sandbox': withOwnDirectory('stateDirectory'),
  'plugin-server': withOwnDirectory('floorDirectory'),
  workspace: withOwnDirectory('mergeDirectory'),
}
