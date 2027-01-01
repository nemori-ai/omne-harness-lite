import type { Exchange } from '@omne-harness/im-contract'
import type { Deps } from './deps.ts'
import { requestOf } from './giving.ts'
import { later, type Register } from './register.ts'

/** What the last words given to the session that answers went by. */
export const batchRequests = ({ id, batch }: Exchange): readonly string[] =>
  batch === null
    ? []
    : (['message', 'notice'] as const).map(about => requestOf(id, batch.from, batch.to, about))

/** Calls off what a conversation that answers wrote before it had read the last words, or before the person took over. It is looked after until no such round goes on: one that still thinks would ask the person in a moment. */
export function createDrafts(
  { talks, clock, limits }: Pick<Deps, 'talks' | 'clock' | 'limits'>,
  register: Register,
) {
  return {
    /** Whether nothing of it is left. */
    async settles(tenant: string, exchange: Exchange): Promise<boolean> {
      const { draft, home } = exchange
      if (draft === undefined) return true
      const session = home?.session ?? null
      const unread = draft === 'stale' ? batchRequests(exchange) : null
      const answer =
        session === null
          ? 'settled'
          : await talks.callsOff(tenant, { session, unread }).catch(() => 'unknown' as const)
      await register.change(tenant, exchange.id, async now => {
        if (answer !== 'settled')
          return {
            command: { exchange: now, due: later(clock.now(), limits.lookMs) },
            answer: null,
          }
        if (now.draft !== draft || now.batch?.to !== exchange.batch?.to) return { answer: null }
        const { draft: _settled, ...rest } = now
        return { command: { exchange: rest }, answer: null }
      })
      return answer === 'settled'
    },
  }
}
export type Drafts = ReturnType<typeof createDrafts>
