import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId, WorkAt, WorkPort } from '@omne-harness/session-contract'
import { workLinesKey } from '@omne-harness/session-cordis-contract/cordis'

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' })
const NONE = Object.freeze({ kind: 'none' })
const NOT_HERE = 'Session is not here now'
const AWAY = Object.freeze({ kind: 'later', diagnostic: NOT_HERE })
const UNREAD = Object.freeze({ kind: 'unavailable', diagnostic: NOT_HERE })

export type WorkReads = Pick<WorkPort, 'lineOf' | 'standing' | 'voiceOf'>

/** What the work of sessions is, read at each call: Session absent now is unavailable, never a none. */
export function workReadsOf(ctx: Context): WorkReads {
  const lines = () => ctx.get(workLinesKey, false) ?? undefined
  return {
    lineOf: async at => lines()?.lineOf(at) ?? UNAVAILABLE,
    standing: async at => lines()?.standing(at) ?? UNAVAILABLE,
    voiceOf: async at => lines()?.voiceOf(at) ?? UNAVAILABLE,
  }
}

/** The work of sessions as one part of the system has it: what it sends, it sends as `principal`. */
export function workPortOf(ctx: Context, principal: unknown): WorkPort {
  const lines = () => ctx.get(workLinesKey, false) ?? undefined
  return {
    ...workReadsOf(ctx),
    stop: async at => lines()?.stop(at) ?? 'later',
    fate: async request => lines()?.fate({ principal, ...request }) ?? UNREAD,
    send: async request => lines()?.send({ principal, ...request }) ?? AWAY,
  }
}

type ByName<R> = (tenant: string, session: string) => Promise<R | typeof NONE>
export type NamedWork = Readonly<{
  lineOf: ByName<Awaited<ReturnType<WorkPort['lineOf']>>>
  standing: ByName<Awaited<ReturnType<WorkPort['standing']>>>
}>

/** The same for a domain that has the tenant and the session as texts: a text that names no tenant has no work. */
export function namedWorkOf({
  lineOf,
  standing,
}: Pick<WorkReads, 'lineOf' | 'standing'>): NamedWork {
  const named =
    <R>(ask: (at: WorkAt) => Promise<R>): ByName<R> =>
    async (text, session) => {
      const tenant = tenantCodec.parse(text)
      return tenant.ok ? ask({ tenant: tenant.value, session: session as SessionId }) : NONE
    }
  return { lineOf: named(lineOf), standing: named(standing) }
}
