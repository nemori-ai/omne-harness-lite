import type { Context } from '@deepseek-ai/cordis'
import { digestOf } from '@omne-harness/authorization'
import { succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolFailure } from '@omne-harness/tool-contract'
import type { EnvironmentPermission, ToolPlaces } from '../../entry/tool-layers.ts'
import { passMemory } from '../authorization/pass-memory.ts'
import { commandPlacesReader } from '../execution-sandbox/command-places.ts'
import { sandboxStandingOf } from '../execution-sandbox/standing.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'

/** Where the starts of each tool may land here. */
export function toolPlacesOf(ctx: Context): ToolPlaces {
  const permissionOf = commandPlacesReader(() => ctx.get(tenantIndependentSettingsKey, false))
  const once = passMemory<Outcome<EnvironmentPermission, ToolFailure>>()
  return async (tenant, _tool, pass) => {
    const key = pass === undefined ? undefined : digestOf([tenant, pass])
    const [standing, permission] = await Promise.all([
      sandboxStandingOf(ctx),
      once(key, () => permissionOf(tenant)),
    ])
    return 'failure' in permission
      ? permission
      : succeed({ sandbox: standing.kind === 'holds', permission: permission.ok })
  }
}
