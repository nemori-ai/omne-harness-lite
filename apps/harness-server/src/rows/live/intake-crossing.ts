import type { IntakeGive, IntakeGiven } from '@omne-harness/live-contract'
import { ABSENT, createBody, matchAsked, type BodyPeers } from '../../locality/index.ts'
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
function givenOf(answer: unknown): IntakeGiven | undefined {
  const said =
    typeof answer === 'object' && answer !== null ? (answer as Record<string, unknown>) : {}
  const { kind, why, detail, waitMs } = said
  if (kind === 'accepted' || kind === 'unknown' || kind === 'unavailable') return { kind }
  if (kind === 'too-fast' && typeof waitMs === 'number') return { kind, waitMs }
  if (kind === 'refused' && typeof why === 'string' && WHY.has(why) && typeof detail === 'string')
    return { kind, why: why as 'no-call', detail }
  return undefined
}

function unpackGive(asking: unknown): IntakeGive | undefined {
  const { tenant, session, source, member, entry, request } = Object(asking) as Record<
    string,
    unknown
  >
  if (![tenant, session, source, member, request].every(text)) return undefined
  return { tenant, session, source, member, entry, request } as IntakeGive
}

function bodyPeersOf(holders: SessionHolders | undefined): BodyPeers | undefined {
  if (holders === undefined) return undefined
  return {
    self: holders.self,
    ask: async (owner, topic, asking) => {
      const told = await holders.ask(owner, topic, asking)
      return told.kind === 'answered'
        ? { kind: 'answered', answer: { kind: 'answered', answer: told.answer } }
        : told
    },
    answer: () => () => undefined,
    async holderOf(domain) {
      if (domain.scope.kind !== 'tenant') return null
      const prefix = `session/${domain.scope.tenant}/`
      const session = domain.transactionDomain.startsWith(prefix)
        ? domain.transactionDomain.slice(prefix.length)
        : ''
      return holders.holderOf(domain.scope.tenant, session)
    },
  }
}

/** A call is in the process that holds its session: an entry no call here takes goes to that process, once. */
export function crossingGive(holders: () => SessionHolders | undefined, here: Give): Give {
  const details = new WeakMap<IntakeGive, string>()
  const body = createBody<IntakeGive, IntakeGiven>(
    () => bodyPeersOf(holders()),
    new Set(),
    INTAKE_GIVE_TOPIC,
    input => ({ kind: 'session', tenant: input.tenant, session: input.session }),
    {
      async answer(input) {
        const local = await here(input)
        if (!noCall(local)) return local
        details.set(input, (local as Extract<IntakeGiven, { kind: 'refused' }>).detail)
        return ABSENT
      },
      read: givenOf,
      drop: () => undefined,
    },
  )
  return async input =>
    matchAsked(await body.ask(input), {
      answered: answer => answer,
      absent: () => ({
        kind: 'refused',
        why: 'no-call',
        detail: details.get(input) ?? 'no call open here',
      }),
      unavailable: () => UNAVAILABLE,
      unknown: () => UNKNOWN,
    })
}

/** This worker takes an entry another worker was handed, into a call it has open. */
export function answerGives(holders: SessionHolders, here: Give): () => void {
  const body = createBody<IntakeGive, IntakeGiven>(
    () => ({
      self: holders.self,
      ask: (owner, topic, asking) => holders.ask(owner, topic, asking),
      answer: (topic, by) =>
        holders.answer(topic, async raw => {
          if (unpackGive(raw) === undefined)
            throw new TypeError(
              'live.intake-give: tenant, session, source, member and request are texts',
            )
          const reply = (await by(raw)) as { kind: string; answer?: IntakeGiven }
          return reply.kind === 'answered'
            ? reply.answer
            : { kind: 'refused', why: 'no-call', detail: noCallDetail }
        }),
      holderOf: async () => null,
    }),
    new Set(),
    INTAKE_GIVE_TOPIC,
    input => ({ kind: 'session', tenant: input.tenant, session: input.session }),
    {
      async answer(input) {
        const local = await here(input)
        if (!noCall(local)) return local
        noCallDetail = (local as Extract<IntakeGiven, { kind: 'refused' }>).detail
        return ABSENT
      },
      unpackAsking: unpackGive,
      read: givenOf,
      drop: () => undefined,
    },
  )
  let noCallDetail = 'no call open here'
  return () => body.withdraw()
}
