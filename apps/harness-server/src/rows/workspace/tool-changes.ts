import type { Context } from '@deepseek-ai/cordis'
import { tenantEquals, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { canonicalDigest, type OwedFileChanges } from '@omne-harness/tool'
import type { ToolCallId, ToolFileTouch } from '@omne-harness/tool-contract'
import type { FileChangeKeeper } from '@omne-harness/tool-host-local'
import {
  instanceId,
  relativePath,
  type ChangeAuthor,
  type ChangedFile,
  type InstanceAt,
  type WorkspaceFileChanges,
} from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import type { SessionScopeOwnershipSource } from '../../entry/session-scope-source.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'
import { pinnedWorkspace } from '../tool-runtime/pinned-root.ts'

/** An agent as the one who made a change, by the session it worked in, or by the call when that is not known. */
export const agentAuthor = (reference: string): ChangeAuthor => ({ reference, name: 'agent' })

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
  /** How long the session a call was made in is asked for; then the call is named itself. */
  authorWaitMs: number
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
    async changed(owed, { workspace: text, instance: name, files: touched }, waitedMs) {
      const { tenant, call } = owed
      const workspace = workspaceCodec.parse(text)
      const instance = instanceId(name)
      if (!workspace.ok || instance === null) return nowhere(call, name)
      const changes = ports.changes()
      if (changes === undefined) return NO_RECORD
      const author = await authorOf(ports.owners(), owed)
      if (author === null && waitedMs < ports.authorWaitMs)
        return 'whose scope the call was made in cannot be read'
      const reference = author ?? `call:${call}`
      const at = { workspace: workspace.value, instance }
      const made = touched.filter(({ kind }) => kind !== 'read')
      const recorded = await changes.record(tenant, at, {
        id: `call:${canonicalDigest([call, instance])}`,
        atMs: Math.max(...made.map(({ atMs }) => atMs)),
        by: agentAuthor(reference),
        files: made.map(changedFile).filter(file => file !== null),
      })
      if (recorded.kind === 'unavailable') return recorded.diagnostic
      if (recorded.kind === 'recorded' && author !== null) return null
      ports.warn(
        recorded.kind === 'recorded'
          ? `what the call ${call} changed was recorded without the session that made it`
          : `what the call ${call} changed was not recorded: ${recorded.reason}`,
      )
      return missedAt(tenant, at)
    },

    async missed({ tenant, call }, pinned) {
      const workspace = pinnedWorkspace(pinned.id)
      const instance = instanceId(pinned.instance)
      if (workspace === null || instance === null) return nowhere(call, pinned.instance)
      return missedAt(tenant, { workspace, instance })
    },
  }
}

export const toolChangesKept = (ctx: Context, authorWaitMs: number): FileChangeKeeper =>
  keepToolChanges({
    changes: () => ctx.get(workspaceContentsKey, false)?.changes,
    owners: () => toolHitlHolder(ctx).scopeOwners(),
    authorWaitMs,
    warn: line => ctx.logger('workspace').warn(line),
  })
