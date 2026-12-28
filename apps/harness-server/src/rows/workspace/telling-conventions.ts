import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  conventionsAreTold,
  workspaceTellingConventionsSettings,
} from '@omne-harness/workspace-local'
import type { TenantIndependentSettingsService } from '../governance/independent-settings-service.ts'

/** Whether agents of a tenant are told what a directory is. A setting that cannot be read now is one that was not turned on. */
export function conventionsToldReader(
  settings: () => Pick<TenantIndependentSettingsService, 'valuesOf'> | undefined,
) {
  return async (tenant: TenantId): Promise<boolean> => {
    const text = tenantCodec.encode(tenant)
    if (!text.ok) return false
    try {
      const set = await settings()?.valuesOf(text.value, workspaceTellingConventionsSettings)
      return set !== undefined && set !== 'unknown' && conventionsAreTold(set)
    } catch {
      return false
    }
  }
}
