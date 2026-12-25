import type { Context } from '@deepseek-ai/cordis'
import { workspaceCodec, type Access } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool'
import type {
  ToolCallId,
  ToolFileTouch,
  ToolFileTouches,
  ToolInstanceTouches,
} from '@omne-harness/tool-contract'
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

type Changes = Pick<WorkspaceFileChanges<unknown>, 'record' | 'missed'>

async function recordIn(
  changes: Changes,
  { principal, tenant, call }: Told,
  touched: ToolInstanceTouches,
  { isWhole }: Whole,
): Promise<string | null> {
  const workspace = workspaceCodec.parse(touched.workspace)
  const instance = instanceId(touched.instance)
  if (!workspace.ok || instance === null) return null
  const at = { workspace: workspace.value, instance }
  const files = touched.files.map(changedFile).filter(file => file !== null)
  const session = sessionWorkOf(principal, tenant)?.session
  const id = `call:${canonicalDigest([call, instance])}`
  const reference = session === undefined ? `call:${call}` : `session:${session}`
  const change = { id, by: { reference, name: AGENT }, files }
  const recorded =
    files.length === 0 ? null : await changes.record({ principal, tenant }, at, change)
  if (!isWhole) await changes.missed({ principal, tenant }, at)
  if (recorded === null || recorded.kind === 'recorded') return null
  return recorded.kind === 'refused' ? recorded.reason : recorded.diagnostic
}

/** What a call changed goes into the record of each instance it was done in, under the session that made it. Answers why, for what was not recorded. */
export async function recordToolChange(
  changes: Changes,
  call: Told,
  { instances }: ToolFileTouches,
  told: Whole,
): Promise<readonly string[]> {
  const answers = await Promise.all(
    instances.map(touched => recordIn(changes, call, touched, told)),
  )
  return answers.filter(why => why !== null)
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
      whys => {
        for (const why of whys) warn(call.call, why)
      },
      (error: unknown) => warn(call.call, String(error)),
    )
  }
}
