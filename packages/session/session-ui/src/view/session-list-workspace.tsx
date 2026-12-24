import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@omne-harness/ui-kit'
import { useMemo, useRef } from 'react'
import type { ListedWorkspace } from '../model/session-list.ts'
import type { WorkspaceSelectionStore } from '../model/workspace-selection.ts'
import { useOffered } from './use-offered.ts'

const ALL = '::all'

/** Two workspaces of one name are told apart by the label the lists of workspaces give them. */
function useNamed(
  store: WorkspaceSelectionStore,
  tenant: string,
  inUse: readonly ListedWorkspace[],
): readonly ListedWorkspace[] {
  const offered = useOffered(store, tenant)
  return useMemo(() => {
    const labels = new Map(
      offered.kind === 'listed' ? offered.choices.map(each => [each.workspace, each.label]) : [],
    )
    return inUse.map(each =>
      inUse.some(other => other !== each && other.name === each.name)
        ? { ...each, name: labels.get(each.workspace) ?? `${each.name}（${each.workspace}）` }
        : each,
    )
  }, [offered, inUse])
}

/** Which sessions the list shows; not there while the tenant's sessions all work in one workspace. */
export function ListWorkspace({
  store,
  tenant,
  inUse,
  narrowed,
  onNarrow,
}: {
  readonly store: WorkspaceSelectionStore
  readonly tenant: string
  readonly inUse: readonly ListedWorkspace[]
  readonly narrowed: string | null
  readonly onNarrow: (workspace: string | null) => void
}) {
  const named = useNamed(store, tenant, inUse)
  const kept = useRef<ListedWorkspace | null>(null)
  const found = named.find(each => each.workspace === narrowed)
  if (found !== undefined) kept.current = found
  if (narrowed === null && named.length < 2) return null
  const gone = narrowed !== null && found === undefined ? kept.current : null
  return (
    <div className="omne-sessions-workspace">
      <Select
        value={narrowed ?? ALL}
        onValueChange={value => onNarrow(value === ALL ? null : value)}
      >
        <SelectTrigger aria-label="列出哪个工作区的会话" size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>全部工作区</SelectItem>
          {[...named, ...(gone === null ? [] : [gone])].map(each => (
            <SelectItem key={each.workspace} value={each.workspace}>
              {each.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
