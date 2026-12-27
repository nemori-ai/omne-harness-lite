import type { ConsumptionId } from './identity.ts'
import { inSegment } from './segment.ts'
import { hasBeenAttached } from './workspace-selection.ts'
import type { WorkSnapshot, WorkspaceDirectoryVisit } from './values.ts'

/** Reduce confirmed directory visits for the selected binding. The log retains every original visit. */
export function activeWorkspaceVisit(
  previous: WorkspaceDirectoryVisit | undefined,
  visit: WorkspaceDirectoryVisit,
): WorkspaceDirectoryVisit {
  const sameBinding =
    previous?.generation === visit.generation &&
    previous.workspace === visit.workspace &&
    previous.instance === visit.instance
  const batch = visit.batch ?? (sameBinding ? previous.batch : undefined)
  const existing = sameBinding && previous.batch === batch ? previous.directories : []
  return {
    ...visit,
    ...(batch === undefined ? {} : { batch }),
    directories: [...new Set([...existing, ...visit.directories])].sort(),
  }
}

type VisitFields = 'workspaceVisits' | 'workspaceVisit' | 'workspaceBackgroundVisits'
type VisitState = Pick<WorkSnapshot, 'creation' | 'changes' | 'segment' | 'workEntryIndex'> & {
  -readonly [K in VisitFields]?: NonNullable<WorkSnapshot[K]>
}
type Visited = Pick<WorkSnapshot, 'creation' | 'changes' | VisitFields>

export const directoryVisitsIn = ({
  directoryVisits,
  directoryVisit,
}: Readonly<{
  directoryVisits?: readonly WorkspaceDirectoryVisit[]
  directoryVisit?: WorkspaceDirectoryVisit
}>): readonly WorkspaceDirectoryVisit[] =>
  directoryVisits ?? (directoryVisit === undefined ? [] : [directoryVisit])

const foregroundOf = ({ workspaceVisits, workspaceVisit }: Visited) =>
  workspaceVisits ?? (workspaceVisit === undefined ? [] : [workspaceVisit])

/** The directories still worked in, by the workspaces that stayed attached since: one taken away meanwhile starts anew. */
export function workspaceVisitsNow(state: Visited): readonly WorkspaceDirectoryVisit[] {
  const background = (state.workspaceBackgroundVisits ?? []).map(({ visit }) => visit)
  return [...foregroundOf(state), ...background].filter(visit => hasBeenAttached(state, visit))
}

// A call of an earlier session that reports late: the current one never worked in that directory.
function boundBefore(state: VisitState, consumption: ConsumptionId): boolean {
  const call = state.workEntryIndex?.calls.find(item => item.consumption === consumption)
  return call !== undefined && !inSegment(state, call.registered)
}

/** A foreground batch and each unresolved background outcome have independent lifetimes, in each workspace by itself. */
export function applyWorkspaceVisit(
  state: VisitState,
  consumption: ConsumptionId,
  visit: WorkspaceDirectoryVisit,
): void {
  if (!hasBeenAttached(state, visit)) return
  if (visit.batch !== undefined) {
    if (boundBefore(state, consumption)) return
    const { instance } = visit
    const held = foregroundOf(state).filter(each => hasBeenAttached(state, each))
    const active = activeWorkspaceVisit(
      held.find(each => each.instance === instance),
      visit,
    )
    state.workspaceVisits = [...held.filter(each => each.instance !== instance), active]
    delete state.workspaceVisit
    return
  }
  const pending = [...(state.workspaceBackgroundVisits ?? [])]
  const index = pending.findIndex(
    item => item.consumption === consumption && item.visit.instance === visit.instance,
  )
  if (index < 0) pending.push({ consumption, visit })
  else pending[index] = { ...pending[index]!, visit }
  state.workspaceBackgroundVisits = pending
}
