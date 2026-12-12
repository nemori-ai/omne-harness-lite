import type { IntakeGive, IntakeGiven } from '@omne-harness/live-contract'
import type { SessionHolders } from '../../session-holders.ts'

/** The ask by which a worker hands an entry to the worker that holds the session, where its call is. */
export const INTAKE_GIVE_TOPIC = 'live.intake-give'

type Give = (input: IntakeGive) => Promise<IntakeGiven>

const UNAVAILABLE: IntakeGiven = { kind: 'unavailable' }
const UNKNOWN: IntakeGiven = { kind: 'unknown' }
const WHY = new Set(['no-call', 'source-off', 'invalid'])
const noCall = (given: IntakeGiven): boolean => given.kind === 'refused' && given.why === 'no-call'
const text = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** What a holder said, read strictly: an answer that is none of Live's is not known. */
function givenOf(answer: unknown): IntakeGiven {
  const said =
    typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {}
  const { kind, why, detail, waitMs } = said
  if (kind === 'accepted' || kind === 'unknown' || kind === 'unavailable') return { kind }
  if (kind === 'too-fast' && typeof waitMs === 'number') return { kind, waitMs }
  if (kind === 'refused' && typeof why === 'string' && WHY.has(why) && typeof detail === 'string')
    return { kind, why: why as 'no-call', detail }
  return UNKNOWN
}

/** A call is in the process that holds its session: an entry no call here takes goes to that process, once. */
export function crossingGive(holders: () => SessionHolders | undefined, here: Give): Give {
  return async input => {
    const local = await here(input)
    const peers = noCall(local) ? holders() : undefined
    if (peers === undefined) return local
    const holder = await peers.holderOf(input.tenant, input.session).catch(() => undefined)
    if (holder === undefined) return UNAVAILABLE
    if (holder === null || holder.owner === peers.self) return local
    if (!holder.live) return UNAVAILABLE
    const told = await peers.ask(holder.owner, INTAKE_GIVE_TOPIC, input).catch(() => undefined)
    return told?.kind === 'answered' ? givenOf(told.answer) : UNKNOWN
  }
}

/** This worker takes an entry another worker was handed, into a call it has open. */
export function answerGives(holders: SessionHolders, here: Give): () => void {
  return holders.answer(INTAKE_GIVE_TOPIC, async asking => {
    const { tenant, session, source, member, entry, request } = Object(asking) as Record<
      string,
      unknown
    >
    if (![tenant, session, source, member, request].every(text))
      throw new TypeError('live.intake-give: tenant, session, source, member and request are texts')
    return here({ tenant, session, source, member, entry, request } as IntakeGive)
  })
}
