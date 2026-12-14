import type { Inspections } from '@omne-harness/interface-access'
import type { UnitPeers } from '@omne-harness/sqlite-provider'
import { ABSENT, createBody, matchAsked } from '../../locality/index.ts'

/** The ask by which one worker has another ask the clients of a tenant. */
export const INSPECT_TOPIC = 'interface.inspect'

export type InspectHere = Inspections['inspect']

type Peers = Pick<UnitPeers, 'self' | 'ask' | 'answer' | 'holderOf'>
type Answer = Awaited<ReturnType<InspectHere>>
type Asking = Readonly<{ tenant: string; asked: Parameters<InspectHere>[1] }>

/** Bytes cross between workers as base64 text; everything else crosses as it is. */
const packed = (value: unknown): unknown => {
  if (value instanceof Uint8Array) return { base64: Buffer.from(value).toString('base64') }
  if (Array.isArray(value)) return value.map(packed)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, packed(each)]))
}

const unpacked = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(unpacked)
  if (typeof value !== 'object' || value === null) return value
  const entries = Object.entries(value)
  const [only] = entries
  if (entries.length === 1 && only?.[0] === 'base64' && typeof only[1] === 'string')
    return new Uint8Array(Buffer.from(only[1], 'base64'))
  return Object.fromEntries(entries.map(([key, each]) => [key, unpacked(each)]))
}

/** A look goes to the worker that holds the tenant unit: the clients of the tenant observe there. Where nobody holds it,
 *  or its holder cannot be asked, this one asks its own clients. */
export function meetingInspect(peers: Peers | undefined, here: InspectHere): InspectHere {
  const body = createBody<Asking, Answer>(
    () =>
      peers === undefined
        ? undefined
        : {
            self: peers.self,
            holderOf: domain => peers.holderOf(domain),
            answer: () => () => undefined,
            ask: async (owner, topic, asking) => {
              const told = await peers.ask(owner, topic, asking)
              return told.kind === 'answered'
                ? { kind: 'answered', answer: { kind: 'answered', answer: told.answer } }
                : told
            },
          },
    new Set(),
    INSPECT_TOPIC,
    ({ tenant }) => ({ kind: 'tenant', tenant }),
    {
      answer: async () => ABSENT,
      packAsking: ({ tenant, asked }) => packed({ tenant, asked }),
      read: raw => unpacked(raw) as Answer,
      drop: () => undefined,
    },
  )
  return async (tenant, asked, signal) => {
    if (peers === undefined) return here(tenant, asked, signal)
    const reply = await body.ask({ tenant, asked })
    if (signal?.aborted === true) return { kind: 'cancelled' }
    return matchAsked<Answer, Promise<Answer>>(reply, {
      answered: async answer => answer,
      absent: () => here(tenant, asked, signal),
      unavailable: () => here(tenant, asked, signal),
      unknown: () => here(tenant, asked, signal),
    })
  }
}

/** This worker asks its own clients for another worker; an answer carries its bytes as base64 text. */
export function answerInspections(peers: Peers, here: InspectHere): () => void {
  const body = createBody<Asking, Answer>(
    () => ({
      self: peers.self,
      holderOf: domain => peers.holderOf(domain),
      ask: (owner, topic, asking) => peers.ask(owner, topic, asking),
      answer: (topic, by) =>
        peers.answer(topic, async raw => {
          const reply = (await by(raw)) as { kind: string; answer?: unknown }
          return reply.answer
        }),
    }),
    new Set(),
    INSPECT_TOPIC,
    ({ tenant }) => ({ kind: 'tenant', tenant }),
    {
      answer: async ({ tenant, asked }) => here(tenant, asked),
      unpackAsking: raw => unpacked(raw) as Asking,
      packAnswer: answer => packed(answer),
      read: raw => unpacked(raw) as Answer,
      drop: () => undefined,
    },
  )
  return () => body.withdraw()
}
