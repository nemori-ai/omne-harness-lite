import type { Context } from '@deepseek-ai/cordis'
import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import { DEPTH_KINDS, turnDepthAlong, type HistoryEntry } from '@omne-harness/notification-session'
import type { SessionId, SessionWorkPrincipals } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { workReadsOf } from '../session-provider/work-port.ts'

const PAGE_BYTES = 65_536
/** How many pages back the turn before the one in progress is looked for. */
const PAGES = 8

export type TurnDepthPorts = Readonly<{
  workPrincipals(): SessionWorkPrincipals<unknown> | undefined
}>

/** How deep the turn in progress of a session stands, read from its history, and from the ones its work came through, as each session itself. Undefined: it cannot be read now. */
export function turnDepthOf(ctx: Context, ports: TurnDepthPorts) {
  const scope = ctx.intercept(sessionKey, { caller: 'reader' })

  async function* pagesOf(
    tenant: TenantId,
    session: SessionId,
  ): AsyncGenerator<readonly HistoryEntry[] | undefined> {
    const issued = await ports
      .workPrincipals()
      ?.forSession({ actor: 'maintainer', tenant, session })
    const service = scope.get(sessionKey, false) as SessionService | undefined
    if (issued === undefined || service === undefined || !('ok' in issued)) return yield undefined
    const access = { principal: issued.ok, tenant, session }
    const reading = { ...access, kinds: DEPTH_KINDS, pageBytes: PAGE_BYTES }
    let page = await service.history.begin({ ...reading, from: null, direction: 'backward' })
    for (let read = 0; read < PAGES; read += 1) {
      if (!('ok' in page)) return yield undefined
      const { entries, next, exhausted } = page.ok
      yield entries.map(({ kind, payload }) => ({
        kind,
        payload: JSON.parse(writeJsonText(payload)) as unknown,
      }))
      if (exhausted || next === null) return undefined
      page = await service.history.next({ ...access, cursor: next })
    }
    return yield undefined
  }

  return async (tenant: TenantId, session: SessionId): Promise<number | undefined> => {
    const at = await workReadsOf(ctx).standing({ tenant, session })
    if (at.kind !== 'work' && at.kind !== 'on-the-way') return undefined
    const segments = at.segments.slice(0, at.segments.indexOf(session) + 1)
    return turnDepthAlong(tenant, segments, at => pagesOf(tenant, at))
  }
}
