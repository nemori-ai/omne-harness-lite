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
}>

type OwnerOf = ServiceStorage['ownerOf']

export const UNIT_HOLDER_UNREACHABLE = 'unit_holder_unreachable'
const NO_SUCH_ASK = 'storage_service_serves_no_such_ask'

const failed = (error: unknown): AskAnswer => ({
  kind: 'failed',
  diagnostic: error instanceof Error ? error.message : String(error),
})

const plain = (value: unknown): unknown =>
  value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown)

/** The asks this process answers itself: one answerer a topic. One that comes while another answers stands by: it
 * answers from when those before it left, as the next generation of a row does beside the old one. */
function answering() {
  const answers: Record<string, PeerAnswerer> = {}
  const waiting = new Map<string, Readonly<{ by: PeerAnswerer }>[]>()
  const answer: UnitPeers['answer'] = (topic, by) => {
    const line = waiting.get(topic) ?? []
    waiting.set(topic, line)
    const mine = { by }
    line.push(mine)
    answers[topic] = line[0]!.by
    return () => {
      const at = line.indexOf(mine)
      if (at < 0) return
      line.splice(at, 1)
      const [next] = line
      if (next !== undefined) answers[topic] = next.by
      else {
        delete answers[topic]
        waiting.delete(topic)
      }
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
  }
}

export function unitPeers(port: UnitPort, self: string, ownerOf: OwnerOf) {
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
