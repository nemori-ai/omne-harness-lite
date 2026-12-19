import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey, sessionWorkPrincipalsKey } from '@omne-harness/session-cordis-contract/cordis'
import type { EndPausedRun, OpenRunOf, PausedRunEnd } from '../../unit-gate.ts'

const unavailable = (diagnostic: string) => async (): Promise<PausedRunEnd> => ({
  kind: 'unavailable',
  diagnostic,
})

/** The end of a paused unit's open Run, readied before the entry holds the unit: the coordinator's principal is
 *  read first, so that the Run is asked to end at once when the unit is held. */
export function pausedRunEndOf(ctx: Context): EndPausedRun {
  return async (unit, pause) => {
    const tenant = tenantCodec.parse(unit.tenant)
    if (!tenant.ok) return unavailable('the unit names no tenant')
    const named = unit.session as SessionId
    const principals = ctx.get(sessionWorkPrincipalsKey)
    if (principals === undefined) return unavailable('no principals for the session')
    const coordinator = await principals.forSession({
      actor: 'coordinator',
      tenant: tenant.value,
      session: named,
    })
    if ('failure' in coordinator) return unavailable(coordinator.failure.kind)
    const session = ctx.intercept(sessionKey, { caller: 'coordinator' }).get(sessionKey)
    if (session === undefined) return unavailable('the session service is not there')
    return async () => {
      const ended = await session.work.pauseRun({
        principal: coordinator.ok,
        tenant: tenant.value,
        session: named,
        interruptions: pause.interruptions,
        traced: pause.traced,
      })
      return 'failure' in ended
        ? { kind: 'unavailable', diagnostic: ended.failure.kind }
        : { kind: ended.ok.kind }
    }
  }
}

/** Whether a session has a Run open; a session that cannot be read now counts as having none. */
export function openRunReaderOf(ctx: Context): OpenRunOf {
  return async unit => {
    const tenant = tenantCodec.parse(unit.tenant)
    const principals = ctx.get(sessionWorkPrincipalsKey)
    const session = ctx.intercept(sessionKey, { caller: 'coordinator' }).get(sessionKey)
    if (!tenant.ok || principals === undefined || session === undefined) return false
    const access = { tenant: tenant.value, session: unit.session as SessionId }
    const coordinator = await principals.forSession({ actor: 'coordinator', ...access })
    if ('failure' in coordinator) return false
    const work = await session.work.readWork({ principal: coordinator.ok, ...access })
    return !('failure' in work) && work.ok.run.kind === 'active'
  }
}
