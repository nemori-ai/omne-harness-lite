import {
  createChangeObservation,
  type FrameOf,
  type FrameSource,
} from '@omne-harness/access-cordis-contract'
import { tenantEquals, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  authorKind,
  type ChangeAuthor,
  type FileChange,
  type InstanceId,
} from '@omne-harness/workspace-contract'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { prepare, type WorkspaceContributionInput } from './prepare.ts'

type ObserveFiles = WorkspaceProtocol['observations']['observe-files']
type Frame = FrameOf<ObserveFiles>

const CHANGED: Frame = Object.freeze({ kind: 'changed' })

/** What a client that knows no `who` has always shown of a person. */
const nameOf = (by: ChangeAuthor) => (authorKind(by) === 'person' ? '你' : by.name)

/** What did it is told to the tenant it was done for, and to any other only as another participant. */
function changeOf({ files, moved, by }: FileChange, observer: TenantId): Frame {
  return {
    kind: 'changed',
    change: {
      files: [...files],
      moved: [...moved],
      by:
        by === null
          ? { kind: 'unknown' }
          : tenantEquals(by.tenant, observer)
            ? { kind: 'named', name: nameOf(by), who: authorKind(by) }
            : { kind: 'another-participant' },
    },
  }
}

/** The attachment is verified on opening and before every frame, as it is before every read. */
export function createFileObservation(
  input: WorkspaceContributionInput,
): FrameSource<ObserveFiles> {
  return createChangeObservation<ObserveFiles>({
    async admits(login, open) {
      const ready = await prepare(input, login, open.tenant)
      if (ready.outcome !== null) return ready.outcome
      const workspace = workspaceCodec.parse(open.workspace)
      if (!workspace.ok) return 'denied'
      const instance = open.instance as InstanceId
      const verified = await ready.faces.instances.verify(ready.caller, {
        workspace: workspace.value,
        instance,
      })
      if (verified.kind === 'not-permitted') return 'denied'
      return verified.kind === 'attachable' ? 'admitted' : 'basis-unavailable'
    },
    subscribe: ({ tenant, instance }, listener) =>
      input.changes.subscribe(
        { tenant, instance: instance as InstanceId },
        {
          changed: change =>
            change === null ? listener.changed() : listener.changed(changeOf(change, tenant)),
          closed: listener.closed,
        },
      ),
    frame: CHANGED,
  })
}
