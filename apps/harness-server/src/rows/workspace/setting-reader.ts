import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SettingDefinitions } from '@omne-harness/settings'
import type { TenantIndependentSettingsService } from '../governance/independent-settings-service.ts'

/** A number a tenant set. One that cannot be read now holds nothing up: it is what it is by default. */
export function settingReader(
  settings: () => TenantIndependentSettingsService | undefined,
  definitions: SettingDefinitions,
  numberOf: (basis: unknown) => number | null,
  otherwise: number,
) {
  return async (tenant: TenantId): Promise<number> => {
    const service = settings()
    const text = tenantCodec.encode(tenant)
    if (service === undefined || !text.ok) return otherwise
    try {
      const { request } = service.bindingOf(text.value, definitions)
      return numberOf(await service.read(text.value, request)) ?? otherwise
    } catch {
      return otherwise
    }
  }
}
