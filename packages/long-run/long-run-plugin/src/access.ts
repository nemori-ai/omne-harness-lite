import type { Context } from '@deepseek-ai/cordis'
import type { AccessIdentity, ChangeFeed } from '@omne-harness/access-cordis-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { LongRunEntrance } from '@omne-harness/long-run-access'
import { createLongRunAccessPlugin } from '@omne-harness/long-run-access/cordis'
import { longRunsKey } from '@omne-harness/long-run-cordis-contract/cordis'
import type { LongRunHost } from './host.ts'

/** A person is a member acting for their own tenant: the authority of long runs verifies that principal itself. */
export function longRunEntrance(actForMember: AccessIdentity['actFor']): LongRunEntrance {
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

/** The protocol of long runs, mounted at the entry of the server as an effect of the caller. */
export function mountLongRunAccess(ctx: Context, host: LongRunHost, changes: ChangeFeed): void {
  const { apply } = createLongRunAccessPlugin({
    longRuns: at => at.get(longRunsKey, false),
    entrance: at => longRunEntrance(host.actForMember(at)),
    changes: () => changes,
  })
  apply?.(ctx, undefined)
}
