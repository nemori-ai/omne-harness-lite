import type { Context } from '@deepseek-ai/cordis'
import type { LoopOpenings, Opening } from '@omne-harness/agent-contract'
import { agentRequestsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { CallEnds } from '@omne-harness/live-adapters'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { standingConversation } from '@omne-harness/session-adapters/cordis'
import type { SessionId } from '@omne-harness/session-contract'
import { createSessionCalls, type Locality, type SlotAccess } from '../../locality/index.ts'
import { readAsMaintainer } from '../tenant-assets/turn.ts'

/** The ask by which the front of a call opens on the conversation of the session it is for, where that session is held. */
export const OPENING_TOPIC = 'live.opening'

type Prepare = LoopOpenings<unknown>['prepare']
type Asked = Parameters<Prepare>[0]
type Answer = Awaited<ReturnType<Prepare>>

const away = (diagnostic: string) =>
  fail({ kind: 'unavailable', owner: 'live.opening', diagnostic } as const)
const none = (reason: string): Answer => succeed<Opening>({ kind: 'unavailable', reason })

/** Prepares it here, from the conversation of `session` as it is now, read as that session. */
export function openingHere(ctx: Context) {
  return async ({
    session,
    ...asked
  }: Asked & Readonly<{ session: SessionId }>): Promise<Answer> => {
    const { tenant } = asked
    const text = tenantCodec.encode(tenant)
    const read = await readAsMaintainer(ctx, tenant, session)
    const requests = ctx.get(agentRequestsKey, false)
    if (!text.ok || read === undefined || requests === undefined)
      return away('the session the call is with cannot be read now')
    const conversation = standingConversation(text.value, read.work)
    if (conversation === null) return none('the session the call is with is not ready')
    const { advance, action, position, recipient, instructions, inputs } = asked
    return requests.prepareOpening({
      ...read.access,
      ...conversation,
      advance,
      action,
      position,
      recipient,
      instructions,
      // What the front took is of the front: of this conversation nothing is being taken.
      inputs: { ...inputs, ordered: [] },
    })
  }
}

const isOutcome = (value: unknown): value is Outcome<Opening, never> =>
  typeof value === 'object' && value !== null && ('ok' in value || 'failure' in value)

type Ends = (
  at: Readonly<{ principal: unknown; tenant: Asked['tenant'] }>,
) => Promise<CallEnds | null | 'unavailable'>

export function openingsOf(ctx: Context, locality: Locality, endsOf: Ends) {
  const here = openingHere(ctx)
  const calls = createSessionCalls<'prepare'>({
    locality,
    topic: OPENING_TOPIC,
    verifier: () => ctx.get(principalVerifierKey, false) ?? undefined,
    issuer: () => ctx.get(principalIssuerKey, false) ?? undefined,
    ops: { prepare: input => here(input as unknown as Parameters<typeof here>[0]) },
  })
  const prepare: Prepare = async asked => {
    const ends = await endsOf(asked)
    if (ends === 'unavailable') return away('the front of the call cannot be read now')
    if (ends === null) return none('this execution is the front of no call')
    const input = { ...asked, session: ends.line } as unknown as SlotAccess &
      Readonly<{ session: string }>
    const answer = await calls.call('prepare', input)
    if (answer.kind === 'answered' && isOutcome(answer.answer)) return answer.answer
    return away('diagnostic' in answer ? (answer.diagnostic ?? answer.kind) : answer.kind)
  }
  return { prepare, withdraw: () => calls.withdraw() }
}
