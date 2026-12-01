import type { Context } from '@deepseek-ai/cordis'
import type { ChangesPort } from '@omne-harness/assets-access'
import type { AssetChanges } from '@omne-harness/assets-cordis-contract/cordis'
import { canonicalText } from '@omne-harness/authorization'
import { registeredPermissionDeclarations } from '../../entry/permission-declarations.ts'
import type { SettingsChanges } from '../governance/tenant-settings-service.ts'

// The observation follows the assets of a tenant, its settings, and the permission declarations that make a setting a permission.
// Governance adopts a declaration after the asset change that brought it, so the asset feed alone reads too early.
export function settingsChanges(
  ctx: Context,
  assets: AssetChanges,
  settings: () => SettingsChanges | undefined,
): ChangesPort {
  return {
    subscribe(tenant, listener) {
      const declared = () => canonicalText(registeredPermissionDeclarations(ctx, tenant))
      let last = declared()
      const stopDeclarations = ctx.on('dynamis-cordis/changed', () => {
        const now = declared()
        if (now === last) return
        last = now
        listener.changed()
      })
      const stopAssets = assets.subscribe(tenant, listener)
      const stopSettings = settings()?.(tenant, () => listener.changed()) ?? (() => {})
      return () => {
        stopDeclarations()
        stopAssets()
        stopSettings()
      }
    },
  }
}
