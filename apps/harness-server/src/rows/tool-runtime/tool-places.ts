import type { Context } from '@deepseek-ai/cordis'
import { succeed } from '@omne-harness/operation-result'
import type { ToolPlaces } from '../../entry/tool-layers.ts'
import { commandPlacesReader } from '../execution-sandbox/command-places.ts'
import { sandboxStandingOf } from '../execution-sandbox/standing.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'

/** Where the starts of each tool may land here. */
export function toolPlacesOf(ctx: Context): ToolPlaces {
  const permissionOf = commandPlacesReader(() => ctx.get(tenantIndependentSettingsKey, false))
  return async tenant => {
    const [standing, permission] = await Promise.all([sandboxStandingOf(ctx), permissionOf(tenant)])
    return 'failure' in permission
      ? permission
      : succeed({ sandbox: standing.kind === 'holds', permission: permission.ok })
  }
}
