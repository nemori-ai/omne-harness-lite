import { canonicalText } from '@omne-harness/authorization'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { TenantSettingsCatalog } from '@omne-harness/settings'

/** How one request reads the settings catalog: a page of it is captured once for all the request asks of it, and is gone with the request. */
export type CatalogReading = Pick<TenantSettingsCatalog, 'read'>

export function catalogReading(read: CatalogReading['read']): CatalogReading {
  const captured = new Map<string, ReturnType<typeof read>>()
  return Object.freeze<CatalogReading>({
    read(tenant, request) {
      const tenantRef = tenantCodec.encode(tenant)
      if (!tenantRef.ok || request.mode !== 'management' || request.targets.length > 0)
        return read(tenant, request)
      const key = canonicalText([tenantRef.value, request.page ?? null])
      const known = captured.get(key) ?? read(tenant, request)
      captured.set(key, known)
      return known
    },
  })
}
