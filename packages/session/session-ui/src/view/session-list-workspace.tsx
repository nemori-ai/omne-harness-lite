import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { useMemo, useRef } from 'react'
import type { ListedWorkspace } from '../model/session-list.ts'
import type { WorkspacesInUse } from '../model/workspace.ts'
import type { WorkspaceSelectionStore } from '../model/workspace-selection.ts'
import { useOffered } from './use-offered.ts'

const ALL = '::all'

type Named = ListedWorkspace & Readonly<{ name: string }>
export type NameOf = (listed: ListedWorkspace) => string

export const writtenName: NameOf = ({ name }) => name ?? '没记下名字的工作区'

/** The name of a workspace as the session wrote it down, or else as the lists of workspaces give it now. */
export function useNameOf(store: WorkspaceSelectionStore, tenant: string): NameOf {
  const offered = useOffered(store, tenant)
  return useMemo(() => {
    const labels = new Map(
      offered.kind === 'listed' ? offered.choices.map(each => [each.workspace, each.label]) : [],
    )
    return listed => listed.name ?? labels.get(listed.workspace) ?? writtenName(listed)
  }, [offered])
}

/** Two workspaces of one name are told apart by where the lists of workspaces say they are. */
function useNamed(
  store: WorkspaceSelectionStore,
  tenant: string,
  inUse: WorkspacesInUse['workspaces'],
): readonly Named[] {
  const offered = useOffered(store, tenant)
  const nameOf = useNameOf(store, tenant)
  return useMemo(() => {
    const paths = new Map(
      offered.kind === 'listed' ? offered.choices.map(each => [each.workspace, each.path]) : [],
    )
    const named = inUse.map(each => ({ ...each, name: nameOf(each) }))
    return named.map(each =>
      named.some(other => other !== each && other.name === each.name)
        ? { ...each, name: paths.get(each.workspace) ?? `${each.name}（${each.workspace}）` }
        : each,
    )
  }, [offered, inUse, nameOf])
}

/** Which sessions the list shows; not there while the tenant's sessions all work in one workspace. */
export function ListWorkspace({
  store,
  tenant,
  inUse,
  narrowed,
  onNarrow,
  label = '列出哪个工作区的会话',
}: {
  readonly store: WorkspaceSelectionStore
  readonly tenant: string
  readonly inUse: WorkspacesInUse
  readonly narrowed: string | null
  readonly onNarrow: (workspace: string | null) => void
  readonly label?: string
}) {
  const named = useNamed(store, tenant, inUse.workspaces)
  const kept = useRef<Named | null>(null)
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
        <SelectTrigger aria-label={label} size="sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>全部工作区</SelectItem>
          {[...named, ...(gone === null ? [] : [gone])].map(each => (
            <SelectItem key={each.workspace} value={each.workspace}>
              {each.name}
            </SelectItem>
          ))}
          {inUse.more ? (
            <SelectGroup>
              <SelectLabel>没有列全，列出了 {named.length} 个</SelectLabel>
            </SelectGroup>
          ) : null}
        </SelectContent>
      </Select>
    </div>
  )
}
