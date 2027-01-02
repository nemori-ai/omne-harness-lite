import { lstat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { Asker } from '@omne-harness/drb-contract'
import { canonicalHostPath } from '@omne-harness/execution-environment-host-local'
import { access, tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import type { WorkspaceInstances } from '@omne-harness/workspace-contract'
import type { WorkspaceMemberPorts } from '@omne-harness/workspace-drb'
import { placeAgainstRoot } from '../tool-runtime/environment.ts'
import type { WorkspaceOutsideFilesService } from '../workspace-outside-files/service.ts'
import { placeOfDirectory } from '../workspace/place-of.ts'
import { filesScopeOf } from '../workspace-outside-files/reach.ts'

export type WorkspaceSources = Readonly<{
  now(): string
  instances(): Pick<WorkspaceInstances<unknown>, 'verify' | 'enclosing'> | undefined
  outsideFiles(): Pick<WorkspaceOutsideFilesService, 'read'> | undefined
  brought: WorkspaceMemberPorts['brought']
}>

const legalTenant = (asker: Asker) => {
  const parsed = tenantCodec.parse(asker.tenant)
  return parsed.ok ? parsed.value : null
}

/** Whether a link stands anywhere between the root of an instance and a directory under it. What is not there is no link. */
async function goesThroughLink(instance: string, root: string): Promise<boolean> {
  let at = instance
  for (const segment of relative(instance, root).split(sep).filter(Boolean)) {
    at = join(at, segment)
    const found = await lstat(at).catch(() => undefined)
    if (found?.isSymbolicLink() === true) return true
  }
  return false
}

/** The workspace domain as the DRB kind `workspace` asks it, in the asker's name, at each question. */
export function workspaceMemberPorts(sources: WorkspaceSources): WorkspaceMemberPorts {
  return {
    now: () => sources.now(),
    async locate(asker, path) {
      const tenant = legalTenant(asker)
      if (tenant === null) return { kind: 'read', value: null }
      const asked = access(asker.principal, tenant)
      const place = await placeOfDirectory(sources.instances(), asked, path)
      if (place.kind !== 'read') return place
      if (place.value === null) return { kind: 'read', value: null }
      const workspace = workspaceCodec.encode(place.value.workspace)
      return workspace.ok
        ? { kind: 'read', value: { ...place.value, workspace: workspace.value } }
        : { kind: 'unavailable', diagnostic: 'stored-value' }
    },
    brought: sources.brought,
    async verify(asker, at) {
      const instances = sources.instances()
      if (instances === undefined)
        return { kind: 'unavailable', diagnostic: 'the workspace row is not there' }
      const tenant = legalTenant(asker)
      const workspace = workspaceCodec.parse(at.workspace)
      if (tenant === null || !workspace.ok) return { kind: 'not-permitted' }
      return instances.verify(access(asker.principal, tenant), {
        workspace: workspace.value,
        instance: at.instance,
      })
    },
    async place(asker, root, instance) {
      // The member's directory is joined to the instance by its text: a link that came to stand in it would lead elsewhere.
      const outside = (await placeAgainstRoot(instance, root, true)) === 'outside'
      const directory = outside ? undefined : await canonicalHostPath(root, true)
      if (await goesThroughLink(instance, root)) return { kind: 'linked', leads: directory ?? null }
      if (directory === undefined)
        return {
          kind: 'unavailable',
          diagnostic: `the directory ${root} leads outside its workspace instance ${instance}`,
        }
      const reader = sources.outsideFiles()
      const tenant = legalTenant(asker)
      if (reader === undefined || tenant === null)
        return { kind: 'unavailable', diagnostic: 'the setting for files outside is not there' }
      const setting = await reader.read(tenant)
      if ('failure' in setting)
        return {
          kind: 'unavailable',
          diagnostic: `the setting is not readable: ${setting.failure}`,
        }
      return { kind: 'read', value: { directory, files: filesScopeOf(setting.ok, directory) } }
    },
  }
}
