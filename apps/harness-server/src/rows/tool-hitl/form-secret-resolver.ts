import { decodeFormSecretRef } from '@omne-harness/human-intervention'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import type { ToolHitlHolder } from './holder.ts'

/** What a decided form answers about one of its secret fields: the text, or why there is none. */
export type FormSecretAnswer =
  | { readonly kind: 'secret'; readonly text: string }
  | { readonly kind: 'refused'; readonly reason: 'wrong-destination' | 'no-secret' }

const NO_SECRET: FormSecretAnswer = { kind: 'refused', reason: 'no-secret' }

/** The value of one secret field of a decided form, for the session that holds the scope, typed only into the origin the card named. */
export function formSecretOf(
  hitl: ToolHitlHolder,
  tenant: TenantId,
): (input: { scope: string; body: string; destination: string }) => Promise<FormSecretAnswer> {
  return async ({ scope, body, destination }) => {
    const ref = decodeFormSecretRef(body)
    const scoped = decodeScopeRef({ ref: scope })
    const text = tenantCodec.encode(tenant)
    const principal = hitl.registrar(tenant)
    if (ref === undefined || 'failure' in scoped || !text.ok || principal === undefined)
      return NO_SECRET
    const owner = await hitl.scopeOwners()?.lookup(scoped.ok)
    if (owner?.kind !== 'bound' || !tenantEquals(owner.tenant, tenant)) return NO_SECRET
    const at = await hitl.host?.tenant(text.value)
    if (at?.kind !== 'ready') return NO_SECRET
    const taken = await at.tenant.forms.takeFormSecret(principal, {
      ref,
      sessionRef: owner.session,
      destination: { kind: 'browser-origin', origin: destination },
    })
    if (taken.kind === 'secret') return { kind: 'secret', text: taken.text }
    return taken.kind === 'refused' && taken.reason === 'other-destination'
      ? { kind: 'refused', reason: 'wrong-destination' }
      : NO_SECRET
  }
}
