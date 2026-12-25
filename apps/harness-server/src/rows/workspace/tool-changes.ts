import type { Context } from '@deepseek-ai/cordis'
import { workspaceCodec, type Access } from '@omne-harness/legal-identity'
import type { ToolCallId, ToolFileTouch, ToolFileTouches } from '@omne-harness/tool-contract'
import {
  instanceId,
  relativePath,
  type ChangedFile,
  type WorkspaceFileChanges,
} from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'

const AGENT = 'agent'

function changedFile(touch: ToolFileTouch): ChangedFile | null {
  const path = relativePath(touch.path)
  if (path === null) return null
  switch (touch.kind) {
    case 'read':
      return null
    case 'written':
      return {
        kind: 'written',
        path,
        before: touch.before,
        after: touch.version,
        lines: touch.lines,
      }
    case 'moved': {
      const from = relativePath(touch.from)
      return from === null ? null : { kind: 'moved', from, path }
    }
    case 'removed':
      return { kind: 'removed', path, before: touch.before }
  }
}

type Told = Access<unknown> & Readonly<{ call: ToolCallId }>
type Whole = Readonly<{ isWhole: boolean }>

/** What a call changed in its workspace goes into the record there, under the session that made it. */
export async function recordToolChange(
  changes: Pick<WorkspaceFileChanges<unknown>, 'record' | 'missed'>,
  { principal, tenant, call }: Told,
  touches: ToolFileTouches,
  { isWhole }: Whole,
): Promise<string | null> {
  const workspace = workspaceCodec.parse(touches.workspace)
  const instance = instanceId(touches.instance)
  if (!workspace.ok || instance === null) return null
  const at = { workspace: workspace.value, instance }
  const files = touches.files.map(changedFile).filter(file => file !== null)
  const session = sessionWorkOf(principal, tenant)?.session
  const id = `call:${call}`
  const by = { reference: session === undefined ? id : `session:${session}`, name: AGENT }
  const recorded =
    files.length === 0 ? null : await changes.record({ principal, tenant }, at, { id, by, files })
  if (!isWhole) await changes.missed({ principal, tenant }, at)
  if (recorded === null || recorded.kind === 'recorded') return null
  return recorded.kind === 'refused' ? recorded.reason : recorded.diagnostic
}

export function toolChangesRecorded(
  ctx: Context,
): (call: Told, touches: ToolFileTouches, told: Whole) => void {
  const warn = (call: ToolCallId, why: string) =>
    ctx.logger('workspace').warn('what the call %s changed was not recorded: %s', call, why)
  return (call, touches, told) => {
    const changes = ctx.get(workspaceContentsKey, false)?.changes
    if (changes === undefined) return
    recordToolChange(changes, call, touches, told).then(
      why => {
        if (why !== null) warn(call.call, why)
      },
      (error: unknown) => warn(call.call, String(error)),
    )
  }
}
