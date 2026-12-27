import type { Context } from '@deepseek-ai/cordis'
import { ask } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { pluginOfFiber } from '@omne-harness/plugin-protocol'
import {
  WORKSPACE_CONVENTIONS_POINT,
  workspaceCatalogKey,
  workspaceInstancesKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { allowed } from '../tool-bindings/workspace-directory.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import type { PluginReachPorts } from './plugin-reach.ts'

export const conventionInterpreter =
  (ctx: Context): PluginReachPorts['interpreterOf'] =>
  ({ tenant }, convention) => {
    const registry = (ctx.get(dynamisKey) as DynamisService).registry()
    const answer = ask(registry, WORKSPACE_CONVENTIONS_POINT, convention, tenantScope(tenant))
    if (answer.kind === 'unavailable') throw new Error(answer.detail)
    if (answer.kind !== 'one' || answer.holders.length !== 1) return null
    return pluginOfFiber(answer.entry.instance.fiber) ?? null
  }

export const pluginReachPorts = (
  ctx: Context,
  contents: PluginReachPorts['contents'],
): PluginReachPorts => ({
  contents,
  catalog: () => ctx.get(workspaceCatalogKey, false) ?? undefined,
  instances: () => ctx.get(workspaceInstancesKey, false) ?? undefined,
  mayRead: (scope, real) => allowed(scope, 'read', real, 'itself'),
  pinned: ({ tenant }, call) => toolRuntimeHolder(ctx).pinned(tenant, call),
  interpreterOf: conventionInterpreter(ctx),
})
