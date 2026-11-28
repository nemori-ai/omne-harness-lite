import { scopeOfLayer } from '@omne-harness/assets'
import type { Scope } from '@omne-harness/dynamis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'

/** The text of a tenant, as the layers and the registry name it. */
export function tenantText(tenant: TenantId): string {
  const text = tenantCodec.encode(tenant)
  if (!text.ok) throw new TypeError('the tenant of the asker is not a minted TenantId')
  return text.value
}

/** The scope a point is read with for one who acts for this tenant: the layer of the tenant. */
export const tenantScope = (tenant: TenantId): Scope => scopeOfLayer('tenant', tenantText(tenant))
