import type { Context } from '@deepseek-ai/cordis'
import { workspaceCodec, type Access } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool'
import type {
  FixedToolRequest,
  ToolCallId,
  ToolFileTouch,
  ToolFileTouches,
  ToolInstanceTouches,
} from '@omne-harness/tool-contract'
import {
  instanceId,
  relativePath,
  type ChangedFile,
  type InstanceAt,
  type WorkspaceFileChanges,
} from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { pinnedRoot } from '../tool-runtime/pinned-root.ts'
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

type Told = Access<unknown> & Readonly<{ call: ToolCallId; request: FixedToolRequest }>
type Changes = Pick<WorkspaceFileChanges<unknown>, 'record' | 'missed'>

const wasMade = ({ kind }: ToolFileTouch) => kind !== 'read'

async function recordIn(
  changes: Changes,
  { principal, tenant, call }: Told,
  touched: ToolInstanceTouches,
): Promise<string | null> {
  const made = touched.files.filter(wasMade)
  const workspace = workspaceCodec.parse(touched.workspace)
  const instance = instanceId(touched.instance)
  if (made.length === 0 || !workspace.ok || instance === null) return null
  const session = sessionWorkOf(principal, tenant)?.session
  const reference = session === undefined ? `call:${call}` : `session:${session}`
  const at = { workspace: workspace.value, instance }
  const recorded = await changes.record(tenant, at, {
    id: `call:${canonicalDigest([call, instance])}`,
    atMs: Math.max(...made.map(({ atMs }) => atMs)),
    by: { reference, name: AGENT },
    files: made.map(changedFile).filter(file => file !== null),
  })
  if (recorded.kind === 'recorded') return null
  await changes.missed(tenant, at)
  return recorded.kind === 'refused' ? recorded.reason : recorded.diagnostic
}

function placesOf({ directory }: FixedToolRequest): readonly InstanceAt[] {
  const places = new Map<string, InstanceAt>()
  for (const root of directory?.roots ?? []) {
    const { workspace } = pinnedRoot(root) ?? { workspace: null }
    const instance = instanceId(workspace?.instance)
    if (workspace !== null && instance !== null)
      places.set(instance, { workspace: workspace.id, instance })
  }
  return [...places.values()]
}

/** What a call changed goes into the record of each instance it was done in, under the session that made it. What it does not tell of is missing in every one it was pinned to. Answers why, for what was not recorded. */
export async function recordToolChange(
  changes: Changes,
  call: Told,
  { instances, isWhole }: ToolFileTouches,
): Promise<readonly string[]> {
  const answers = await Promise.all(instances.map(touched => recordIn(changes, call, touched)))
  if (!isWhole) await Promise.all(placesOf(call.request).map(at => changes.missed(call.tenant, at)))
  return answers.filter(why => why !== null)
}

export function toolChangesRecorded(ctx: Context): (call: Told, touches: ToolFileTouches) => void {
  const warn = (call: ToolCallId, why: string) =>
    ctx.logger('workspace').warn('what the call %s changed was not recorded: %s', call, why)
  return (call, touches) => {
    const changes = ctx.get(workspaceContentsKey, false)?.changes
    if (changes === undefined) return
    recordToolChange(changes, call, touches).then(
      whys => {
        for (const why of whys) warn(call.call, why)
      },
      (error: unknown) => warn(call.call, String(error)),
    )
  }
}
