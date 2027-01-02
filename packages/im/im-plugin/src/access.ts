import type { Context } from '@deepseek-ai/cordis'
import type { AccessIdentity, ChangeFeed } from '@omne-harness/access-cordis-contract'
import type { ImEntrance } from '@omne-harness/im-access'
import { createImAccessPlugin } from '@omne-harness/im-access/cordis'
import { imExchangesKey } from '@omne-harness/im-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { placeText } from '@omne-harness/session-contract'
import type { ImHost } from './host.ts'
import { accountMaking } from './making.ts'
import { REPLY_AGENT } from './opens.ts'
import { seenOn } from './platforms.ts'

/** A person is a member acting for their own tenant. The IM of a tenant is that person's, so who may act for the tenant may see and move all of it. */
export function imEntrance(actForMember: AccessIdentity['actFor']): ImEntrance {
  return {
    async admit(login, tenant) {
      const text = tenantCodec.encode(tenant)
      if (!text.ok) return { kind: 'basis-unavailable' }
      const issued = await actForMember(login, text.value)
      if (issued.outcome === 'denied') return { kind: 'denied' }
      if (issued.outcome !== 'issued') return { kind: 'basis-unavailable' }
      return { kind: 'admitted', subject: issued.principal }
    },
  }
}

/** The protocol of the IM, mounted at the entry of the server as an effect of the caller. */
export function mountImAccess(ctx: Context, host: ImHost, changes: ChangeFeed): void {
  const seen = seenOn(ctx, changes)
  const { apply } = createImAccessPlugin({
    im: at => at.get(imExchangesKey, false),
    entrance: at => imEntrance(host.actForMember(at)),
    making: at => accountMaking(at, host),
    showing: at => ({
      async mayShow({ tenant, subject: principal, workspace, instance }) {
        const shown = await host.placeShown(at, { principal, tenant, workspace, instance })
        if (shown.kind === 'read') return { kind: 'may', place: placeText(shown.value) }
        return { kind: shown.kind === 'refused' ? 'may-not' : 'unavailable' }
      },
      async goesTo(tenant) {
        const agent = await host.agentNow(at, tenant, REPLY_AGENT)
        return agent?.mapped.initialModelSelection?.name ?? null
      },
    }),
    changes: () => seen,
  })
  apply?.(ctx, undefined)
}
