import { randomUUID } from 'node:crypto'
import type { Inspections } from '@omne-harness/interface-access'
import type { UnitPeers } from '@omne-harness/sqlite-provider'
import { ABSENT, createBody, matchAsked } from '../../locality/index.ts'
import { packedBytes as packed, unpackedBytes as unpacked } from '../../bytes-across.ts'

/** The ask by which one worker has another ask the clients of a tenant, and the one that withdraws it. */
export const INSPECT_TOPIC = 'interface.inspect'
export const INSPECT_CANCEL_TOPIC = 'interface.inspect-cancel'

export type InspectHere = Inspections['inspect']

type Peers = Pick<UnitPeers, 'self' | 'ask' | 'answer' | 'holderOf'>
type Answer = Awaited<ReturnType<InspectHere>>
type Asking = Readonly<{ tenant: string; asked: Parameters<InspectHere>[1]; id?: string }>
type Cancel = Readonly<{ tenant: string; id: string }>
type Cancelled = Readonly<{ kind: 'cancelled' }>

/** A look goes to the worker that holds the tenant unit: the clients of the tenant observe there. Where nobody holds it,
 *  or its holder cannot be asked, this one asks its own clients. */
function askingPeers(peers: Peers | undefined) {
  return () =>
    peers === undefined
      ? undefined
      : {
          self: peers.self,
          holderOf: (domain: Parameters<Peers['holderOf']>[0]) => peers.holderOf(domain),
          answer: () => () => undefined,
          ask: async (owner: string, topic: string, asking: unknown) => {
            const told = await peers.ask(owner, topic, asking)
            return told.kind === 'answered'
              ? ({ kind: 'answered', answer: { kind: 'answered', answer: told.answer } } as const)
              : told
          },
        }
}

const stoppedBy = (signal: AbortSignal | undefined): Promise<'stopped'> =>
  new Promise(done => {
    if (signal?.aborted === true) done('stopped')
    else signal?.addEventListener('abort', () => done('stopped'), { once: true })
  })

export function meetingInspect(peers: Peers | undefined, here: InspectHere): InspectHere {
  const body = createBody<Asking, Answer>(
    askingPeers(peers),
    new Set(),
    INSPECT_TOPIC,
    ({ tenant }) => ({ kind: 'tenant', tenant }),
    {
      answer: async () => ABSENT,
      packAsking: ({ tenant, asked, id }) => packed({ tenant, asked, id }),
      read: raw => unpacked(raw) as Answer,
      drop: () => undefined,
    },
  )
  const cancel = createBody<Cancel, Cancelled>(
    askingPeers(peers),
    new Set(),
    INSPECT_CANCEL_TOPIC,
    ({ tenant }) => ({ kind: 'tenant', tenant }),
    { answer: async () => ABSENT, read: () => ({ kind: 'cancelled' }), drop: () => undefined },
  )
  return async (tenant, asked, signal) => {
    if (peers === undefined) return here(tenant, asked, signal)
    const id = randomUUID()
    const withdraw = () => void cancel.ask({ tenant, id }).catch(() => undefined)
    signal?.addEventListener('abort', withdraw, { once: true })
    const reply = await Promise.race([body.ask({ tenant, asked, id }), stoppedBy(signal)])
    signal?.removeEventListener('abort', withdraw)
    if (reply === 'stopped' || signal?.aborted === true) return { kind: 'cancelled' }
    return matchAsked<Answer, Promise<Answer>>(reply, {
      answered: async answer => answer,
      absent: () => here(tenant, asked, signal),
      unavailable: async () => ({ kind: 'unavailable', why: 'holder-away' }),
      unknown: async () => ({ kind: 'unavailable', why: 'no-reply' }),
    })
  }
}

/** This worker asks its own clients for another worker; an answer carries its bytes as base64 text. */
export function answerInspections(peers: Peers, here: InspectHere): () => void {
  const looking = new Map<string, AbortController>()
  // A withdrawal that came before its look: the look is let go as it arrives. Kept to the last few.
  const early = new Set<string>()
  const answering = <A, R>(topic: string, answer: (asking: A) => Promise<R | typeof ABSENT>) =>
    createBody<A, R>(
      () => ({
        self: peers.self,
        holderOf: domain => peers.holderOf(domain),
        ask: (owner, asked, asking) => peers.ask(owner, asked, asking),
        answer: (asked, by) =>
          peers.answer(asked, async raw => {
            const reply = (await by(raw)) as { kind: string; answer?: unknown }
            return reply.answer
          }),
      }),
      new Set(),
      topic,
      asking => ({ kind: 'tenant', tenant: (asking as { tenant: string }).tenant }),
      {
        answer,
        unpackAsking: raw => unpacked(raw) as A,
        packAnswer: value => packed(value),
        read: raw => unpacked(raw) as R,
        drop: () => undefined,
      },
    )
  const cancels = answering<Cancel, Cancelled>(INSPECT_CANCEL_TOPIC, async ({ id }) => {
    const live = looking.get(id)
    if (live !== undefined) live.abort()
    else {
      early.add(id)
      if (early.size > 256) early.delete(early.values().next().value as string)
    }
    return { kind: 'cancelled' }
  })
  const looks = answering<Asking, Answer>(INSPECT_TOPIC, async ({ tenant, asked, id }) => {
    if (id === undefined) return here(tenant, asked)
    const stop = new AbortController()
    if (early.delete(id)) stop.abort()
    looking.set(id, stop)
    try {
      return await here(tenant, asked, stop.signal)
    } finally {
      looking.delete(id)
    }
  })
  return () => {
    looks.withdraw()
    cancels.withdraw()
  }
}
