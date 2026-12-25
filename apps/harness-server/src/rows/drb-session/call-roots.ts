import { readsOnly } from '@omne-harness/drb-contract'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { DrbPlace } from '@omne-harness/session-adapters'
import type { ToolCallRoot } from '@omne-harness/tool-contract'
import { workspaceMemberTarget, WORKSPACE_KIND } from '@omne-harness/workspace-drb'

type Usable = Extract<DrbPlace, { state: 'usable' }>

function workspaceOf({ ref, within, directory }: Usable): ToolCallRoot['workspace'] {
  const target = ref.kind === WORKSPACE_KIND ? workspaceMemberTarget(ref) : null
  const id = target === null ? undefined : workspaceCodec.parse(target.workspace)
  if (target === null || id?.ok !== true) return null
  return { id: id.value, instance: target.instance, root: within ?? directory }
}

/** The directories a DRB attaches to a call: each with whose files are in it, and what a call may touch because of it. One for reading only lets nothing be written, even where its kind lets it. */
export function rootsInDrb(places: readonly DrbPlace[]): ToolCallRoot[] {
  return places
    .filter(place => place.state === 'usable')
    .map(place => {
      const { directory: path, ref } = place
      const { read, write } = place.files
      const workspace = workspaceOf(place)
      const lets = {
        ...(read === undefined ? {} : { read }),
        ...(readsOnly(ref) ? { write: [] } : write === undefined ? {} : { write }),
      }
      return {
        path,
        workspace,
        files: lets,
        ...(workspace === null ? { source: JSON.stringify(ref) } : {}),
      }
    })
}
