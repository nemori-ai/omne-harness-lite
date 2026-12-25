import { layoutStands } from './state-layout-marker.ts'
import { acquireStateLock, type StateLock } from './state-lock.ts'
import { refusedByStamp } from './state-stamp.ts'
import { pluginRows, type TreeRow } from './types.ts'

export type OpenedState =
  | Readonly<{ kind: 'open'; lock: StateLock }>
  | Readonly<{ kind: 'refused'; reason: string }>

/** Takes the state directory for one serve process. The stamp is read before the lock, so a refused
 *  directory is not written at all, and again under it; a directory of the old layout is then moved. */
export async function openState(
  stateRoot: string,
  rows: readonly TreeRow[],
  note: (line: string) => void,
): Promise<OpenedState> {
  let lock: StateLock | undefined
  const refused = (reason: string): OpenedState => {
    lock?.release()
    return { kind: 'refused', reason }
  }
  try {
    const unknown = refusedByStamp(stateRoot)
    if (unknown !== null) return refused(unknown)
    const taken = acquireStateLock(stateRoot)
    if (taken.kind === 'in-use')
      return refused(`state-root-in-use: another serve process works on ${stateRoot}`)
    lock = taken.lock
    const changed = refusedByStamp(stateRoot)
    if (changed !== null) return refused(changed)
    const plugins = pluginRows(rows)
    if (layoutStands(plugins)) return { kind: 'open', lock }
    const { migrateServeState } = await import('./state-layout.ts')
    const layout = await migrateServeState(stateRoot, plugins)
    if (layout.kind === 'failed') return refused(`state-layout-not-migrated: ${layout.diagnostic}`)
    if (layout.kind === 'migrated')
      note(
        `state-layout-migrated: ${String(layout.sessions)} sessions of ${String(layout.tenants)} tenants, ${String(layout.rows)} rows, ${String(layout.unnamed)} shared bodies no session names; the old storage is kept at ${layout.backup}`,
      )
    return { kind: 'open', lock }
  } catch (error) {
    return refused(`state-root-unusable: ${error instanceof Error ? error.message : String(error)}`)
  }
}
