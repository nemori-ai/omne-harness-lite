import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { leaseKeyOf } from './leases.ts'
import {
  connectStorage,
  type AskAnswer,
  type ServiceStorage,
  type StorageAsks,
  type UnitOwner,
} from './service.ts'

export type UnitPort = Readonly<{ prefix: string; suffix: string }>

export type PeerAnswerer = (asking: unknown) => Promise<unknown>

/** What the plugins of a process that holds units ask those of another, by the name the other holds units under. */
export type UnitPeers = Readonly<{
  self: string
  answer(topic: string, by: PeerAnswerer): () => void
  ask(owner: string, topic: string, asking: unknown): Promise<AskAnswer>
  holderOf(unit: DomainRef): Promise<UnitOwner | null | undefined>
  heldBefore(unit: DomainRef): Promise<readonly string[] | undefined>
}>

type Held = Pick<ServiceStorage, 'holders' | 'holding'>

type OwnerOf = ServiceStorage['ownerOf']

export const UNIT_HOLDER_UNREACHABLE = 'unit_holder_unreachable'
const NO_SUCH_ASK = 'storage_service_serves_no_such_ask'

const failed = (error: unknown): AskAnswer => ({
  kind: 'failed',
  diagnostic: error instanceof Error ? error.message : String(error),
})

const plain = (value: unknown): unknown =>
  value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown)

/** The asks this process answers itself: one answerer a topic. */
function answering() {
  const answers: Record<string, PeerAnswerer> = {}
  const answer: UnitPeers['answer'] = (topic, by) => {
    if (Object.hasOwn(answers, topic)) throw new Error(`the topic ${topic} is answered already`)
    answers[topic] = by
    return () => {
      if (answers[topic] === by) delete answers[topic]
    }
  }
  const own = async (topic: string, asking: unknown): Promise<AskAnswer> => {
    const by = Object.hasOwn(answers, topic) ? answers[topic] : undefined
    if (by === undefined) return { kind: 'failed', diagnostic: NO_SUCH_ASK }
    try {
      return { kind: 'answered', answer: plain(await by(plain(asking))) }
    } catch (error) {
      return failed(error)
    }
  }
  return { answers, answer, own }
}

/** The peers of the one process there is: it holds every unit, and no other process can be asked. */
export function alonePeers(self: string): UnitPeers {
  const { answer, own } = answering()
  return {
    self,
    answer,
    ask: async (owner, topic, asking) =>
      owner === self
        ? own(topic, asking)
        : { kind: 'unknown', diagnostic: UNIT_HOLDER_UNREACHABLE },
    holderOf: async () => ({ owner: self, live: true }),
    heldBefore: async () => [],
  }
}

export function unitPeers(port: UnitPort, self: string, ownerOf: OwnerOf, held: Held) {
  const before = new Map<string, Readonly<{ epoch: number; names: readonly string[] }>>()
  const heldBefore: UnitPeers['heldBefore'] = async unit => {
    const key = leaseKeyOf(unit.scope, unit.transactionDomain)
    const epoch = held.holding(key)
    const known = before.get(key)
    if (known !== undefined && known.epoch === epoch) return known.names
    const names = (await held.holders(key))?.filter(name => name !== self)
    if (names !== undefined && epoch !== undefined) before.set(key, { epoch, names })
    return names
  }
  const links = new Map<string, Promise<ServiceStorage>>()
  const { answers, answer, own } = answering()
  const linked = (owner: string): Promise<ServiceStorage> => {
    const known = links.get(owner)
    if (known !== undefined) return known
    const dialed = connectStorage(`${port.prefix}${owner}${port.suffix}`)
    links.set(owner, dialed)
    void dialed.catch(() => links.delete(owner))
    return dialed
  }
  const peers: UnitPeers = {
    self,
    answer,
    ask: (owner, topic, asking) =>
      owner === self
        ? own(topic, asking)
        : linked(owner).then(
            holder => holder.ask(topic, asking),
            (): AskAnswer => ({ kind: 'unknown', diagnostic: UNIT_HOLDER_UNREACHABLE }),
          ),
    holderOf: unit => ownerOf(leaseKeyOf(unit.scope, unit.transactionDomain)),
    heldBefore,
  }
  const asks: StorageAsks = answers
  return {
    peers,
    asks,
    readerOf: (owner: string): Pick<SqlStorage, 'read'> | undefined =>
      owner === self
        ? undefined
        : {
            read: (request, options) =>
              linked(owner)
                .then(holder => holder.read(request, options))
                .catch(() => ({
                  kind: 'unavailable' as const,
                  requestKey: request.requestKey,
                  reason: 'domain_unavailable' as const,
                  diagnostic: UNIT_HOLDER_UNREACHABLE,
                })),
          },
    close: (): void => {
      for (const link of links.values()) void link.then(holder => holder.close()).catch(() => {})
    },
  }
}
