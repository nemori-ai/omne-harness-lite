import type { Context } from '@deepseek-ai/cordis'
import { tenantEquals, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { canonicalDigest, type OwedFileChanges } from '@omne-harness/tool'
import type { ToolCallId, ToolFileTouch } from '@omne-harness/tool-contract'
import type { FileChangeKeeper } from '@omne-harness/tool-host-local'
import {
  instanceId,
  relativePath,
  type ChangedFile,
  type InstanceAt,
  type WorkspaceFileChanges,
} from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import type { SessionScopeOwnershipSource } from '../../entry/session-scope-source.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'
import { pinnedRoot } from '../tool-runtime/pinned-root.ts'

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

type Changes = Pick<WorkspaceFileChanges<unknown>, 'record' | 'missed'>
type Owners = Pick<SessionScopeOwnershipSource, 'lookup'>

export type ToolChangePorts = Readonly<{
  changes(): Changes | undefined
  owners(): Owners | undefined
  warn(line: string): void
}>

const NO_RECORD = 'there is no record of the files here'
const NOT_NOTED = 'the record cannot be written'

/** Who made it: the session whose scope the call was made in, or the call itself when it is none's any more. */
async function authorOf(
  owners: Owners | undefined,
  { tenant, call, request }: OwedFileChanges,
): Promise<string | null> {
  const scope = decodeScopeRef({ ref: request.requesterScope.ref })
  if ('failure' in scope) return `call:${call}`
  const owner = await owners?.lookup(scope.ok)
  if (owner === undefined || owner.kind === 'unavailable') return null
  return owner.kind === 'bound' && tenantEquals(owner.tenant, tenant)
    ? `session:${owner.session}`
    : `call:${call}`
}

/** Puts what a call changed into the record of each instance, in the name of the host: it asks for no standing. */
export function keepToolChanges(ports: ToolChangePorts): FileChangeKeeper {
  async function missedAt(tenant: TenantId, at: InstanceAt): Promise<string | null> {
    const changes = ports.changes()
    if (changes === undefined) return NO_RECORD
    return (await changes.missed(tenant, at, 'told-again')) ? null : NOT_NOTED
  }

  const nowhere = (call: ToolCallId, name: string): null => {
    ports.warn(`the call ${call} changed files in ${name}, which names no instance`)
    return null
  }

  return {
    async changed(owed, { workspace: text, instance: name, files: touched }) {
      const { tenant, call } = owed
      const workspace = workspaceCodec.parse(text)
      const instance = instanceId(name)
      if (!workspace.ok || instance === null) return nowhere(call, name)
      const changes = ports.changes()
      if (changes === undefined) return NO_RECORD
      const reference = await authorOf(ports.owners(), owed)
      if (reference === null) return 'whose scope the call was made in cannot be read'
      const at = { workspace: workspace.value, instance }
      const made = touched.filter(({ kind }) => kind !== 'read')
      const recorded = await changes.record(tenant, at, {
        id: `call:${canonicalDigest([call, instance])}`,
        atMs: Math.max(...made.map(({ atMs }) => atMs)),
        by: { reference, name: AGENT },
        files: made.map(changedFile).filter(file => file !== null),
      })
      if (recorded.kind === 'recorded') return null
      if (recorded.kind === 'unavailable') return recorded.diagnostic
      ports.warn(`what the call ${call} changed was not recorded: ${recorded.reason}`)
      return missedAt(tenant, at)
    },

    async missed({ tenant, call }, root) {
      const pinned = pinnedRoot({ path: root.root, workspace: root })
      const instance = instanceId(root.instance)
      if (pinned?.workspace == null || instance === null) return nowhere(call, root.instance)
      return missedAt(tenant, { workspace: pinned.workspace.id, instance })
    },
  }
}

export const toolChangesKept = (ctx: Context): FileChangeKeeper =>
  keepToolChanges({
    changes: () => ctx.get(workspaceContentsKey, false)?.changes,
    owners: () => toolHitlHolder(ctx).scopeOwners(),
    warn: line => ctx.logger('workspace').warn(line),
  })
