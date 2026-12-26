import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  outsideFilesIn,
  workspaceOutsideFilesSettings,
  type OutsideFiles,
} from '@omne-harness/workspace-local'
import type { TenantIndependentSettingsService } from '../governance/independent-settings-service.ts'

/** Reads the tenant's setting for files outside the workspace at each ask. Null: it cannot be read now. */
export function outsideFilesReader(settings: () => TenantIndependentSettingsService | undefined) {
  return async (tenant: TenantId): Promise<OutsideFiles | null> => {
    const service = settings()
    const text = tenantCodec.encode(tenant)
    if (service === undefined || !text.ok) return null
    try {
      // Asked at every step and every place: a read that commits its basis would be a write to disk each time.
      const set = await service.valuesOf(text.value, workspaceOutsideFilesSettings)
      return set === 'unknown' ? null : outsideFilesIn(set)
    } catch {
      return null
    }
  }
}
