import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type {} from '@omne-harness/session-cordis-contract/cordis'
import { unitKeyOf, type UnitActivity } from '../../unit-activity.ts'

/** In a worker of a daemon: each commit of a session is noted under its unit, for the daemon to hear at the next beat. */
export function noteCommits(ctx: Context, activity: UnitActivity): void {
  ctx.on('session-cordis-contract/committed', (tenant, session, _revision, _source, kinds) => {
    const text = tenantCodec.encode(tenant)
    if (text.ok) activity.committed(unitKeyOf(text.value, session), kinds)
  })
}
