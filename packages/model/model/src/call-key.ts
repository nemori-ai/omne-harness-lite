import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { ModelCallId } from '@omne-harness/model-contract'

type Call = Readonly<{ tenant: TenantId; call: ModelCallId }>

/** The key of a call within one process; none for a tenant that cannot be encoded. */
export function keyOf(input: Call): string | null {
  const tenant = tenantCodec.encode(input.tenant)
  return tenant.ok ? JSON.stringify([tenant.value, input.call]) : null
}

/** Acts on the key of a call; a call without a key is left as it is. */
export const onKeyOf =
  (act: (key: string) => unknown) =>
  (input: Call): void => {
    const key = keyOf(input)
    if (key) act(key)
  }
