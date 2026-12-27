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
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import type { PluginReachPorts } from './plugin-reach.ts'

export const conventionInterpreter =
  (ctx: Context): PluginReachPorts['interpreterOf'] =>
  ({ tenant }, convention) => {
    const registry = (ctx.get(dynamisKey) as DynamisService).registry()
    const answer = ask(registry, WORKSPACE_CONVENTIONS_POINT, convention, tenantScope(tenant))
    if (answer.kind === 'unavailable') throw new Error(answer.detail)
    return answer.kind === 'one' ? (pluginOfFiber(answer.entry.instance.fiber) ?? null) : null
  }

export const pluginReachPorts = (
  ctx: Context,
  contents: PluginReachPorts['contents'],
): PluginReachPorts => ({
  contents,
  catalog: () => ctx.get(workspaceCatalogKey, false) ?? undefined,
  instances: () => ctx.get(workspaceInstancesKey, false) ?? undefined,
  pinned: ({ tenant }, call) => toolRuntimeHolder(ctx).pinned(tenant, call),
  interpreterOf: conventionInterpreter(ctx),
})
