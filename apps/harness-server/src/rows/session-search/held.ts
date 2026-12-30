import type { Context } from '@deepseek-ai/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import type {
  HistorySearch,
  HistorySearchReply,
  HistorySearchRequest,
} from '@omne-harness/session-search'
import {
  createTenantCalls,
  localityKey,
  type Locality,
  type SlotAccess,
  type TenantCalls,
} from '../../locality/index.ts'

export const SEARCH_HELD_TOPIC = 'session-search.held'

type Op = 'search'
type Request = HistorySearchRequest<unknown>

/** The searches of one tenant are run by the process that holds the tenant, so that how many run at once is counted
 *  in one place. Other processes ask it. */
export function searchAtHolder(
  local: HistorySearch<unknown>,
  ctx: Context,
): HistorySearch<unknown> {
  const held: { calls: TenantCalls<Op> | undefined } = { calls: undefined }
  const ops: Readonly<Record<Op, (input: SlotAccess) => Promise<unknown>>> = {
    search: input =>
      local.search({
        principal: input.principal,
        tenant: input.tenant,
        query: input['query'] as Request['query'],
        cursor: input['cursor'] as Request['cursor'],
        pageSize: input['pageSize'] as Request['pageSize'],
      }),
  }
  ctx.inject([localityKey], function searchAtHolderSlots(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const calls = createTenantCalls<Op>({
        locality,
        topic: SEARCH_HELD_TOPIC,
        verifier: () => child.get(principalVerifierKey, false) ?? undefined,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops,
      })
      held.calls = calls
      return () => {
        held.calls = undefined
        calls.withdraw()
      }
    }, 'session-search.at-holder')
  })
  return {
    // It reads the list of sessions only, which any process may.
    languages: input => local.languages(input),
    async search(input): HistorySearchReply {
      const { calls } = held
      if (calls === undefined) return local.search(input)
      const asked = await calls.call('search', input)
      if (asked.kind === 'answered') return asked.answer as Awaited<HistorySearchReply>
      return {
        failure: {
          kind: 'unavailable',
          diagnostic: `the holder of the tenant cannot be asked: ${asked.kind}`,
        },
      }
    },
  }
}
