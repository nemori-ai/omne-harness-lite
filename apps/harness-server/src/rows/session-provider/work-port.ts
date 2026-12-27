import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId, WorkPort, WorkStanding } from '@omne-harness/session-contract'
import { sessionWorkPortKey } from '@omne-harness/session-cordis-contract/cordis'

const AWAY = { kind: 'unavailable' } as const
const DIAGNOSTIC = 'Session is not here now'

/** The work of threads as one part of the system has it, asked for at each call: what it sends and asks after, it does as `principal`. */
export function workPortOf(ctx: Context, principal: unknown): WorkPort {
  const port = () => ctx.get(sessionWorkPortKey, false)?.of(principal)
  return {
    standing: async at => port()?.standing(at) ?? AWAY,
    send: async input => port()?.send(input) ?? { kind: 'unknown' },
    fate: async input => port()?.fate(input) ?? { ...AWAY, diagnostic: DIAGNOSTIC },
    stop: async input => port()?.stop(input) ?? 'later',
  }
}

/** How some work stands, for who sends nothing to it. */
export const standingIn = (ctx: Context): WorkPort['standing'] =>
  workPortOf(ctx, undefined).standing

/** The same for a domain that has the tenant and the session as texts: a text that names no tenant has no work. */
export const standingByName =
  (standing: WorkPort['standing']) =>
  async (text: string, session: string): Promise<WorkStanding> => {
    const tenant = tenantCodec.parse(text)
    return tenant.ok
      ? standing({ tenant: tenant.value, session: session as SessionId })
      : { kind: 'none' }
  }
