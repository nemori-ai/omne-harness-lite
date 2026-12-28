import type { ContextBlockKey } from '@omne-harness/runtime-context-contract'
import type { SessionContextBlock } from '@omne-harness/session-cordis-contract/cordis'
import type { LineFollower } from './follow.ts'

/** What the model of a session is kept told while a call is open with it. */
export const LIVE_CALL_BLOCK = 'live.call' as ContextBlockKey

export const CALL_NOTE =
  'The person is on a live voice call with you. Everything said on it reaches you as it is said. The last thing you say in a round is spoken to them: say it in a few plain spoken sentences, without lists, tables, code or links read out. What you say while you still work is not spoken.'

export function liveCallBlock(calls: Pick<LineFollower, 'errandsOf'>): SessionContextBlock {
  return {
    async read({ tenant, session }) {
      const errands = calls.errandsOf(tenant, session)
      if (errands === null) return null
      return errands.length === 0
        ? { note: CALL_NOTE }
        : { note: CALL_NOTE, errands_not_answered: errands }
    },
  }
}
