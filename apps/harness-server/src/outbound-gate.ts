import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { storageSyncKey } from '@omne-harness/sql-contract/cordis'

export const OUTBOUND_GATE_KEY = storageSyncKey

export type OutboundScope = Readonly<{ tenant?: string }>

/** What a row hands to a package as its `beforeOutbound`: resolves when the effect may leave, rejects when it may not. */
export type BeforeOutbound = (scope?: OutboundScope) => Promise<void>

export class OutboundRefused extends Error {
  constructor(diagnostic: string | null) {
    super(`what took effect is not on disk: ${diagnostic ?? 'unknown'}`)
    this.name = 'OutboundRefused'
  }
}

/** The gate every effect of a row passes before it leaves the process: what took effect in storage is on disk first. */
export function outboundGateOf(ctx: Context): BeforeOutbound {
  return async scope => {
    const answer = await ctx.storageSync.sync(scope)
    if (answer.kind !== 'synced') throw new OutboundRefused(answer.diagnostic)
  }
}

/** Whether the effect may leave: for a row that answers a refusal in the words of its own port. */
export const mayLeave = (pass: BeforeOutbound, scope?: OutboundScope): Promise<boolean> =>
  pass(scope).then(
    () => true,
    () => false,
  )

/** The scope of an effect that rests on one tenant; a tenant that cannot be written as text asks for every domain. */
export function scopeOfTenant(tenant: TenantId): OutboundScope {
  const text = tenantCodec.encode(tenant)
  return text.ok ? { tenant: text.value } : {}
}
