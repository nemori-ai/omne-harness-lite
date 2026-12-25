import { createHash } from 'node:crypto'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'

/** The name of the directory that holds what is kept for a tenant; undefined for what is no tenant. */
export function tenantDirectory(tenant: TenantId): string | undefined {
  const text = tenantCodec.encode(tenant)
  return text.ok ? createHash('sha256').update(text.value).digest('hex') : undefined
}
