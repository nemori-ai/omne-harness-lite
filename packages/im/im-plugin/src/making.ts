import type { Context } from '@deepseek-ai/cordis'
import { capabilityId } from '@omne-harness/assets'
import { assetPublishingKey } from '@omne-harness/assets-cordis-contract'
import type { AccountMaking } from '@omne-harness/im-access'
import { IM_ACCOUNT_CATEGORY, newImAccount } from '@omne-harness/im-cordis-contract'
import { imExchangesKey } from '@omne-harness/im-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { ImHost } from './host.ts'

type Made = Awaited<ReturnType<AccountMaking['make']>>
const UNAVAILABLE = { kind: 'unavailable' } as const

/** Publishes the account of a platform under its name for the person who asks. One the tenant has is given back as it is: nothing a person changed in it is written over. */
export function accountMaking(ctx: Context, host: Pick<ImHost, 'assets'>): AccountMaking {
  return {
    async make({ tenant: legal, subject, platform, operation }): Promise<Made> {
      const text = tenantCodec.encode(legal)
      const im = ctx.get(imExchangesKey, false)
      const management = host.assets(ctx)
      const publishing = ctx.get(assetPublishingKey, false)
      if (!text.ok || im === undefined || management === undefined || publishing === undefined)
        return UNAVAILABLE
      const tenant = text.value
      const held = await im.accounts.list(tenant)
      if (held.kind !== 'read') return UNAVAILABLE
      const same = held.value.find(each => each.platform === platform)
      if (same !== undefined) return { kind: 'made', account: same.account }

      const view = im.accounts.platforms(tenant).find(each => each.platform === platform)
      const named = capabilityId(IM_ACCOUNT_CATEGORY, platform)
      if (view === undefined || !named.ok) return UNAVAILABLE
      const asking = { tenant, principal: subject, capability: named.id }
      const made: Made = { kind: 'made', account: platform }
      const before = await management.describe(asking)
      if (before.kind === 'asset') return made
      if (before.kind !== 'absent') return { kind: before.kind }
      const content = { kind: 'data', body: newImAccount(view) } as const
      const done = await publishing.publish({ ...asking, operationId: operation, content })
      if (done.kind === 'published') return made
      return done.kind === 'denied' || done.kind === 'unknown' ? { kind: done.kind } : UNAVAILABLE
    },
  }
}
