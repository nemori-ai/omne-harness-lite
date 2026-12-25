import type { Asker } from '@omne-harness/drb-contract'
import { canonicalHostPath } from '@omne-harness/execution-environment-host-local'
import { access, tenantCodec, workspaceCodec } from '@omne-harness/legal-identity'
import type { WorkspaceInstances } from '@omne-harness/workspace-contract'
import type { WorkspaceMemberPorts } from '@omne-harness/workspace-drb'
import { placeAgainstRoot } from '../tool-runtime/environment.ts'
import type { WorkspaceOutsideFilesService } from '../workspace-outside-files/service.ts'
import { filesScopeOf } from '../workspace-outside-files/reach.ts'

export type WorkspaceSources = Readonly<{
  now(): string
  instances(): Pick<WorkspaceInstances<unknown>, 'verify'> | undefined
  outsideFiles(): Pick<WorkspaceOutsideFilesService, 'read'> | undefined
}>

const legalTenant = (asker: Asker) => {
  const parsed = tenantCodec.parse(asker.tenant)
  return parsed.ok ? parsed.value : null
}

/** The workspace domain as the DRB kind `workspace` asks it, in the asker's name, at each question. */
export function workspaceMemberPorts(sources: WorkspaceSources): WorkspaceMemberPorts {
  return {
    now: () => sources.now(),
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
      // The member's directory is joined to the instance by its text: a link in it may lead out.
      const outside = (await placeAgainstRoot(instance, root, true)) === 'outside'
      const directory = outside ? undefined : await canonicalHostPath(root, true)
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
