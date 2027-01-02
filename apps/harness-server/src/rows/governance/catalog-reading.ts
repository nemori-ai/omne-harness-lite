import { tenantCodec } from '@omne-harness/legal-identity'
import type { TenantSettingsCatalog } from '@omne-harness/settings'

/** How one request reads the settings catalog: the whole of its tenant is captured once for all it asks, and is gone with the request. */
export type CatalogReading = Pick<TenantSettingsCatalog, 'read'>

export function catalogReading(read: CatalogReading['read']): CatalogReading {
  let whole: Readonly<{ tenantRef: string; basis: ReturnType<typeof read> }> | undefined
  return Object.freeze<CatalogReading>({
    read(tenant, request) {
      const tenantRef = tenantCodec.encode(tenant)
      if (!tenantRef.ok || request.mode !== 'management' || request.targets.length > 0)
        return read(tenant, request)
      whole ??= { tenantRef: tenantRef.value, basis: read(tenant, request) }
      return whole.tenantRef === tenantRef.value ? whole.basis : read(tenant, request)
    },
  })
}
