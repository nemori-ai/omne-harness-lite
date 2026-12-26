import { workspaceCodec } from '@omne-harness/legal-identity'
import type { DrbPlace } from '@omne-harness/session-adapters'
import type { ToolCallRoot } from '@omne-harness/tool-contract'
import { workspaceMemberTarget, WORKSPACE_KIND } from '@omne-harness/workspace-drb'

type Usable = Extract<DrbPlace, { state: 'usable' }>

function workspaceOf({ ref, within, directory }: Usable): ToolCallRoot['workspace'] {
  const target = ref?.kind === WORKSPACE_KIND ? workspaceMemberTarget(ref) : null
  const id = target === null ? undefined : workspaceCodec.parse(target.workspace)
  if (target === null || id?.ok !== true) return null
  return { id: id.value, instance: target.instance, root: within ?? directory }
}

/** The directories a DRB attaches to a call: each with whose files are in it, and what a call may touch because of it as the step worked it out. One that does not say what it is names nothing to ask, so nobody can tell that it may be worked in. */
export function rootsInDrb(places: readonly DrbPlace[]): ToolCallRoot[] {
  return places
    .filter(place => place.state === 'usable')
    .map(place => {
      const { directory: path, ref = null } = place
      const { read, write } = place.files
      const workspace = workspaceOf(place)
      const files = {
        ...(read === undefined ? {} : { read }),
        ...(write === undefined ? {} : { write }),
      }
      return {
        path,
        workspace,
        files,
        ...(workspace === null ? { source: JSON.stringify(ref) } : {}),
      }
    })
}
