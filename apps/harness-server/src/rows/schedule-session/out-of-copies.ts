import type { Context } from '@deepseek-ai/cordis'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { ScheduleSessionDefaults } from '@omne-harness/schedule-contract'
import type { SessionAccess, WorkSnapshot } from '@omne-harness/session-contract'
import { instanceId, type InstanceId, type InstanceView } from '@omne-harness/workspace-contract'
import {
  workspaceCatalogKey,
  workspaceInstancesKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { sessionWorkingDirectoryKey } from '../session-ad03/working-directory.ts'
import { instancesOf } from '../session-others-changed/ports.ts'

type Resource = Pick<
  NonNullable<ScheduleSessionDefaults['forNew']>,
  'workspace' | 'drbRef' | 'emptied' | 'holdsCopy'
>

/** The instance no copy is above of; null: it is none of these. */
export function topSourceOf(
  instances: readonly Pick<InstanceView, 'instance' | 'copyOf'>[],
  from: InstanceId,
): InstanceId | null {
  let at: InstanceId | null = from
  for (const _ of instances) {
    const found = instances.find(({ instance }) => instance === at)
    if (found === undefined) return null
    if (found.copyOf === null) return found.instance
    at = found.copyOf
  }
  return null
}

/** What a schedule may keep of the place of a session: a copy goes with the work it was made for, so its source stands in for it. Undefined: it cannot be told now. */
export async function outOfCopies(
  ctx: Context,
  access: SessionAccess<unknown>,
  work: WorkSnapshot,
  resource: Resource,
): Promise<Resource | undefined> {
  const catalog = ctx.get(workspaceCatalogKey, false)
  async function above(text: string, named: string) {
    const [workspace, instance] = [workspaceCodec.parse(text), instanceId(named)]
    if (!workspace.ok || instance === null) return null
    const view = await catalog?.describe(access, workspace.value)
    if (view?.kind !== 'read') return null
    const source = topSourceOf(view.value.instances, instance)
    return source === null ? null : { workspace: workspace.value, instance, source }
  }

  if (resource.drbRef !== undefined) {
    const { principal, tenant } = access
    const directory = ctx.get(sessionWorkingDirectoryKey, false)
    const at = await directory?.inForce({ principal, tenant, snapshot: work })
    if (at === undefined || 'unavailable' in at) return undefined
    const all = await Promise.all(instancesOf(at).map(each => above(each.workspace, each.instance)))
    if (all.includes(null)) return undefined
    const isAny = all.some(each => each !== null && each.source !== each.instance)
    return isAny ? { ...resource, holdsCopy: true } : resource
  }
  if (resource.workspace === null) return resource
  const { workspaceRef, instanceRef } = resource.workspace
  const found = await above(workspaceRef, instanceRef)
  if (found === null) return undefined
  const { workspace, instance, source } = found
  if (source === instance) return resource
  const there = await ctx
    .get(workspaceInstancesKey, false)
    ?.verify(access, { workspace, instance: source })
  if (there?.kind !== 'attachable') return undefined
  const { attachment } = there
  return {
    workspace: { workspaceRef, instanceRef: attachment.instance, basisRef: attachment.basis },
  }
}
