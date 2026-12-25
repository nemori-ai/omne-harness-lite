import { basename } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { access, workspaceCodec, type WorkspaceId } from '@omne-harness/legal-identity'
import type { WorkspaceTargetCheck, WorkspaceTargets } from '@omne-harness/session-access'
import type { AttachedWorkspace } from '@omne-harness/session-contract'
import {
  instanceId,
  type Verification,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'

export const nameOfDirectory = (directory: string): string => basename(directory) || directory

function attachedDirectly(
  at: Readonly<{ workspace: WorkspaceId; instance: string }>,
  directory: string,
): AttachedWorkspace {
  const workspace = workspaceCodec.encode(at.workspace)
  if (!workspace.ok) throw new TypeError('an attachable workspace is minted by its codec')
  const { instance } = at
  return {
    workspace: workspace.value,
    instance,
    name: nameOfDirectory(directory),
    writable: true,
  }
}

/** Workspace's verification of an instance in the words of a session's selection. */
export function targetOf(
  verification: Verification,
  at: Readonly<{ workspace: WorkspaceId; instance: string }>,
): WorkspaceTargetCheck {
  switch (verification.kind) {
    case 'attachable': {
      const { evidence, ...target } = verification
      const attached = attachedDirectly(at, target.directory)
      return { ...target, attached, basis: evidence }
    }
    case 'not-permitted':
    case 'instance-unavailable':
      return { kind: 'refused', reason: verification.kind }
    case 'unavailable':
      return { kind: 'unavailable' }
  }
}

export function workspaceTargetsOf(
  instances: Pick<WorkspaceInstances<unknown>, 'verify'> | undefined,
): WorkspaceTargets | undefined {
  if (instances === undefined) return undefined
  return {
    async check({ principal, tenant, workspace, instance }) {
      const named = instanceId(instance)
      if (named === null) return { kind: 'refused', reason: 'not-permitted' }
      const at = { workspace, instance: named }
      return targetOf(await instances.verify(access(principal, tenant), at), at)
    },
  }
}

export function workspaceTargets(ctx: Context): WorkspaceTargets | undefined {
  return workspaceTargetsOf(ctx.get(workspaceInstancesKey))
}
