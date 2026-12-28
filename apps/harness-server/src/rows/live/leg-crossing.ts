import type { LegCalls } from '@omne-harness/live-adapters'
import type { LegRef } from '@omne-harness/live-contract'
import { ABSENT, matchAsked, type Locality } from '../../locality/index.ts'

/** The ask by which the call of a front reaches the leg of its device, in the process that holds the session the call is with. */
export const HANDSHAKE_TOPIC = 'live.handshake'

type Op = keyof LegCalls
type Asking = Readonly<{ op: Op; input: Readonly<{ leg: LegRef }> }>
type Reply = Readonly<{ kind: string }>

const OPS: ReadonlySet<string> = new Set<Op>(['take', 'answer', 'notOpened', 'closed'])
const UNAVAILABLE = { kind: 'unavailable' } as const
const text = (value: unknown): value is string => typeof value === 'string' && value !== ''

function askingOf(raw: unknown): Asking | undefined {
  const { op, input } = Object(raw) as Partial<Asking>
  const { tenant, session, leg } = Object(Object(input).leg) as Partial<LegRef>
  return OPS.has(String(op)) && [tenant, session, leg].every(text) ? (raw as Asking) : undefined
}
const replyOf = (raw: unknown): Reply | undefined =>
  text((Object(raw) as Partial<Reply>).kind) ? (raw as Reply) : undefined

/** The legs of this process, and those of the process that holds the session of one that is not here. */
export function crossingLegs(
  locality: Locality,
  legs: LegCalls,
): LegCalls & Readonly<{ withdraw(): void }> {
  const here = ({ op, input }: Asking) => legs[op](input as never) as Promise<Reply>
  const body = locality.body<Asking, Reply>(
    HANDSHAKE_TOPIC,
    ({ input: { leg } }) => ({ kind: 'session', tenant: leg.tenant, session: leg.session }),
    {
      async answer(asking) {
        const reply = await here(asking)
        return reply.kind === 'unavailable' ? ABSENT : reply
      },
      unpackAsking: askingOf,
      read: replyOf,
      drop: () => undefined,
    },
  )
  const crossing =
    (op: Op) =>
    async (input: Asking['input']): Promise<never> =>
      matchAsked(await body.ask({ op, input }), {
        answered: reply => reply,
        absent: () => UNAVAILABLE,
        unavailable: () => UNAVAILABLE,
        unknown: () => UNAVAILABLE,
      }) as never
  return {
    take: crossing('take'),
    answer: crossing('answer'),
    notOpened: crossing('notOpened'),
    closed: crossing('closed'),
    withdraw: () => body.withdraw(),
  }
}
