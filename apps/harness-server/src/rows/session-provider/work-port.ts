import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  createWorkPort,
  type SessionFailure,
  type SessionId,
  type WorkAt,
  type WorkPort,
  type WorkRead,
  type WorkStanding,
} from '@omne-harness/session-contract'
import { sessionWorkPrincipalsKey } from '@omne-harness/session-cordis-contract/cordis'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import { cancelRunOf, inputFateRead, sessionsPortDeps } from '../session-input-sources/port.ts'

const AWAY: Readonly<{ failure: SessionFailure }> = Object.freeze({
  failure: {
    kind: 'unavailable',
    owner: '@omne-harness/session-provider',
    diagnostic: 'Session is not here now',
  },
})

/** The record of some work as its coordinator reads it, wherever the work is held. */
async function recordOf(ctx: Context, at: WorkAt): Promise<WorkRead> {
  if (ctx.get(sessionWorkPrincipalsKey, false) === undefined) return 'unavailable'
  const issued = await coordinatorPrincipalsOf(ctx)(at)
  if ('failure' in issued) return issued.failure.kind === 'denied' ? 'none' : 'unavailable'
  const work = await sessionWorkReaderOf(ctx)({ principal: issued.ok, ...at, opensAtRest: true })
  return work === undefined || 'failure' in work ? 'unavailable' : work.ok
}

/** The work of threads as one part of the system has it, read at each call: what it sends and asks after, it does as `principal`. */
export function workPortOf(ctx: Context, principal: unknown): WorkPort {
  return createWorkPort({
    read: at => recordOf(ctx, at),
    accept: async input => sessionsPortDeps(ctx).accept()?.({ principal, ...input }) ?? AWAY,
    fate: async input => inputFateRead(ctx)()?.({ principal, ...input }) ?? AWAY,
    cancelRun: async input => {
      const { tenant, session } = input
      const issued = await ctx
        .get(sessionWorkPrincipalsKey, false)
        ?.forSession({ actor: 'maintainer', tenant, session })
      if (issued === undefined || 'failure' in issued) return AWAY
      return cancelRunOf(ctx)()?.({ principal: issued.ok, ...input }) ?? AWAY
    },
  })
}

/** How some work stands, for who sends nothing to it. */
export const standingIn = (ctx: Context): WorkPort['standing'] => workPortOf(ctx, undefined).standing

/** The same for a domain that has the tenant and the session as texts: a text that names no tenant has no work. */
export const standingByName =
  (standing: WorkPort['standing']) =>
  async (text: string, session: string): Promise<WorkStanding> => {
    const tenant = tenantCodec.parse(text)
    return tenant.ok
      ? standing({ tenant: tenant.value, session: session as SessionId })
      : { kind: 'none' }
  }
