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

/** What a call changed in its workspace goes into the record there, under the session that made it. */
export async function recordToolChange(
  changes: Pick<WorkspaceFileChanges<unknown>, 'record'>,
  { principal, tenant, call }: Told,
  touches: ToolFileTouches,
): Promise<string | null> {
  const workspace = workspaceCodec.parse(touches.workspace)
  const instance = instanceId(touches.instance)
  const files = touches.files.map(changedFile).filter(file => file !== null)
  if (!workspace.ok || instance === null || files.length === 0) return null
  const session = sessionWorkOf(principal, tenant)?.session
  const recorded = await changes.record(
    { principal, tenant },
    { workspace: workspace.value, instance },
    {
      id: `call:${call}`,
      by: {
        reference: session === undefined ? `call:${call}` : `session:${session}`,
        name: AGENT,
      },
      files,
    },
  )
  if (recorded.kind === 'recorded') return null
  return recorded.kind === 'refused' ? recorded.reason : recorded.diagnostic
}

export function toolChangesRecorded(ctx: Context): (call: Told, touches: ToolFileTouches) => void {
  const warn = (call: ToolCallId, why: string) =>
    ctx.logger('workspace').warn('what the call %s changed was not recorded: %s', call, why)
  return (call, touches) => {
    const changes = ctx.get(workspaceContentsKey, false)?.changes
    if (changes === undefined) return
    recordToolChange(changes, call, touches).then(
      why => {
        if (why !== null) warn(call.call, why)
      },
      (error: unknown) => warn(call.call, String(error)),
    )
  }
}
