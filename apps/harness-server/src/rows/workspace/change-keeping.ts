import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  changeKeepMsOf,
  DEFAULT_CHANGE_KEEP_MS,
  workspaceChangeKeepingSettings,
} from '@omne-harness/workspace-local'
import type { TenantIndependentSettingsService } from '../governance/independent-settings-service.ts'

/** A setting that cannot be read now holds up no record: the change is kept as long as by default. */
export function changeKeepingReader(settings: () => TenantIndependentSettingsService | undefined) {
  return async (tenant: TenantId): Promise<number> => {
    const service = settings()
    const text = tenantCodec.encode(tenant)
    if (service === undefined || !text.ok) return DEFAULT_CHANGE_KEEP_MS
    try {
      const { request } = service.bindingOf(text.value, workspaceChangeKeepingSettings)
      return changeKeepMsOf(await service.read(text.value, request)) ?? DEFAULT_CHANGE_KEEP_MS
    } catch {
      return DEFAULT_CHANGE_KEEP_MS
    }
  }
}
