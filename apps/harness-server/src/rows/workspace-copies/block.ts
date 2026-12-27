import type { ContextBlockKey } from '@omne-harness/runtime-context-contract'
import { access, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import {
  instanceId,
  type CopyTold,
  type InstanceId,
  type WorkspaceCopies,
} from '@omne-harness/workspace-contract'

export const WORKSPACE_COPY_BLOCK = 'session.workspace-copy' as ContextBlockKey

const NOTE =
  'You work in a copy of the workspace. It keeps only the files apart: processes, ports, databases and requests that were sent are shared with everybody else. When you end your round, the system brings what you changed into the source: do not merge, copy or commit it there yourself.'

const INSTANCES_REMEMBERED = 5_000

export type CopyBlockPorts = Readonly<{
  copies(): Pick<WorkspaceCopies<unknown>, 'tell'> | undefined
  /** The instances the session has attached at this step. Null: they cannot be told now. */
  attached(
    at: Readonly<{ principal: unknown; tenant: TenantId; session: SessionId }>,
  ): Promise<readonly string[] | null>
}>

const itemOf = ({ workspace, source, name, notHere, prepare, check, directory }: CopyTold) => {
  const text = workspaceCodec.encode(workspace)
  return {
    name,
    directory,
    workspace: text.ok ? text.value : '',
    source,
    ...(notHere.count === 0 ? {} : { ignoredAndNotCopied: notHere.first }),
    ...(prepare === null ? {} : { prepare }),
    ...(check === null ? {} : { check }),
  }
}

/** One item for each copy the session has attached. What a copy is does not change while it is there, so what was told of it stays as it was told. */
export function workspaceCopyBlock(ports: CopyBlockPorts): SessionContextBlock {
  const known = new Map<InstanceId, CopyTold | null>()
  const remember = (instance: InstanceId, told: CopyTold | null): void => {
    known.set(instance, told)
    const [oldest] = known.keys()
    if (known.size > INSTANCES_REMEMBERED && oldest !== undefined) known.delete(oldest)
  }
  return {
    async read({ principal, tenant, session }) {
      const copies = ports.copies()
      const attached = await ports.attached({ principal, tenant, session })
      if (copies === undefined || attached === null) return undefined
      const told: CopyTold[] = []
      for (const text of new Set(attached)) {
        const instance = instanceId(text)
        if (instance === null) continue
        const before = known.get(instance)
        const now =
          before === undefined ? await copies.tell(access(principal, tenant), instance) : before
        if (now === 'unavailable') return undefined
        if (before === undefined) remember(instance, now)
        if (now !== null) told.push(now)
      }
      return told.length === 0 ? null : { note: NOTE, copies: told.map(itemOf) }
    },
  }
}
