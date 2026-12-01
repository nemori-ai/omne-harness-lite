import type { Context } from '@deepseek-ai/cordis'
import { writeJsonText } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  DEPTH_KINDS,
  unitInputOf,
  wakeDepthIn,
  type HistoryEntry,
} from '@omne-harness/notification-session'
import type { SessionId, SessionWorkPrincipals } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'

const PAGE_BYTES = 65_536
/** How many pages back the turn before the one in progress is looked for. */
const PAGES = 8

export type TurnDepthPorts = Readonly<{
  workPrincipals(): SessionWorkPrincipals<unknown> | undefined
}>

/** How deep the turn in progress of a session stands, read from its history as the session itself. Undefined: it cannot be read now. */
export function turnDepthOf(ctx: Context, ports: TurnDepthPorts) {
  const scope = ctx.intercept(sessionKey, { caller: 'reader' })
  return async (tenant: TenantId, session: SessionId): Promise<number | undefined> => {
    const issued = await ports
      .workPrincipals()
      ?.forSession({ actor: 'maintainer', tenant, session })
    const service = scope.get(sessionKey, false) as SessionService | undefined
    if (issued === undefined || service === undefined || !('ok' in issued)) return undefined
    const access = { principal: issued.ok, tenant, session }
    const reading = { ...access, kinds: DEPTH_KINDS, pageBytes: PAGE_BYTES }
    const inputOf = unitInputOf(tenant, session)
    const entries: HistoryEntry[] = []
    let page = await service.history.begin({ ...reading, from: null, direction: 'backward' })
    for (let read = 0; read < PAGES; read += 1) {
      if (!('ok' in page)) return undefined
      for (const { kind, payload } of page.ok.entries)
        entries.push({ kind, payload: JSON.parse(writeJsonText(payload)) as unknown })
      const found = wakeDepthIn(entries, inputOf)
      const { next, exhausted } = page.ok
      if (found.complete || exhausted || next === null) return found.depth
      page = await service.history.next({ ...access, cursor: next })
    }
    return undefined
  }
}
