import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'

/** How many sessions at rest stay warm in a worker when the row does not say: as many as keep their working copy. */
export const WARM_SESSIONS = 256

type Named = Readonly<{ tenant: string; session: string }>

export type RestedSessions = Readonly<{
  /** The unit of the session was let go: its work ended and nobody watches it. */
  rested(named: Named): void
  /** The session is worked on again. */
  woke(named: Named): void
}>

/** The sessions at rest a worker still keeps warm, the longest at rest first: past `most` the coldest is let go whole.
 *  One in use again is left alone; it comes back here at its next rest. */
export function restedSessions(
  input: Readonly<{
    most: number
    inUse(named: Named): boolean
    letGo(named: Named): void
  }>,
): RestedSessions {
  const warm = new Map<string, Named>()
  const keyOf = ({ tenant, session }: Named): string => JSON.stringify([tenant, session])
  return {
    rested(named) {
      const key = keyOf(named)
      warm.delete(key)
      warm.set(key, named)
      for (const [coldest, at] of warm) {
        if (warm.size <= input.most) return
        warm.delete(coldest)
        if (!input.inUse(at)) input.letGo(at)
      }
    },
    woke: named => void warm.delete(keyOf(named)),
  }
}

/** Tells every holder of this process that a session is let go; what one of them throws keeps no other from hearing. */
export function tellLetGo(ctx: Context): (named: Named) => void {
  return ({ tenant, session }) => {
    const parsed = tenantCodec.parse(tenant)
    if (!parsed.ok) return
    ctx
      .parallel('session-cordis-contract/let-go', parsed.value, session as SessionId)
      .catch((cause: unknown) =>
        ctx.logger('session-storage').warn(`a holder did not let a session go: ${String(cause)}`),
      )
  }
}
