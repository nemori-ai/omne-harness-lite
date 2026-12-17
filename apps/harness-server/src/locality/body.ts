import { sessionDomainOf, slotDomainOf, type DomainRef } from '@omne-harness/sql-contract'
import type { AskAnswer, UnitPeers } from '@omne-harness/sqlite-provider'
import { SYSTEM_UNIT_DOMAIN, TENANT_UNIT_DOMAIN } from '../unit-gate.ts'
import { ABSENT, type Asked, type BodyHandle, type Here, type UnitRef } from './types.ts'

export type BodyPeers = Pick<UnitPeers, 'self' | 'ask' | 'answer' | 'holderOf'>

type WireReply = Readonly<{ kind: 'absent' }> | Readonly<{ kind: 'answered'; answer: unknown }>

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
}

function domainOfUnit(unit: UnitRef): DomainRef | undefined {
  switch (unit.kind) {
    case 'session':
      return {
        scope: { kind: 'tenant', tenant: unit.tenant },
        transactionDomain: sessionDomainOf(unit.tenant, unit.session),
      }
    case 'tenant':
      return {
        scope: { kind: 'tenant', tenant: unit.tenant },
        transactionDomain: TENANT_UNIT_DOMAIN,
      }
    case 'system':
      return {
        scope: { kind: 'system' },
        transactionDomain: SYSTEM_UNIT_DOMAIN,
      }
    case 'slot':
      return unit.tenant === undefined
        ? undefined
        : {
            scope: { kind: 'tenant', tenant: unit.tenant },
            transactionDomain: slotDomainOf(unit.tenant, unit.slot),
          }
  }
}

function decodeWireReply<R>(told: AskAnswer, read: (raw: unknown) => R | undefined): Asked<R> {
  if (told.kind !== 'answered') {
    return { kind: 'unknown', diagnostic: told.diagnostic }
  }
  if (!isObject(told.answer)) {
    return { kind: 'unknown', diagnostic: 'malformed_holder_answer' }
  }
  if (told.answer['kind'] === 'absent') {
    return { kind: 'absent' }
  }
  if (told.answer['kind'] !== 'answered') {
    return { kind: 'unknown', diagnostic: 'malformed_holder_answer' }
  }
  const parsed = read(told.answer['answer'])
  return parsed === undefined
    ? { kind: 'unknown', diagnostic: 'malformed_holder_answer' }
    : { kind: 'answered', answer: parsed }
}

async function resolveOwner(
  peers: BodyPeers,
  unit: UnitRef,
): Promise<
  | Readonly<{ kind: 'localOrUnheld' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'remote'; owner: string }>
> {
  if (unit.kind === 'slot' && unit.tenant === undefined) {
    return unit.slot === peers.self
      ? { kind: 'localOrUnheld' }
      : { kind: 'remote', owner: unit.slot }
  }
  const domain = domainOfUnit(unit)
  if (domain === undefined) return { kind: 'localOrUnheld' }
  const holder = await peers.holderOf(domain).catch(() => undefined)
  if (holder === undefined) {
    return { kind: 'unavailable', diagnostic: 'unit_ledger_unavailable' }
  }
  if (holder === null || holder.owner === peers.self) {
    return { kind: 'localOrUnheld' }
  }
  if (!holder.live) {
    return { kind: 'unavailable', diagnostic: 'unit_holder_down' }
  }
  return { kind: 'remote', owner: holder.owner }
}

export function createBody<A, R>(
  peersOf: () => BodyPeers | undefined,
  drops: Set<(unit: UnitRef) => void>,
  topic: string,
  of: (asking: A) => UnitRef,
  here: Here<A, R>,
): BodyHandle<A, R> {
  const drop = (unit: UnitRef): void => here.drop(unit)
  drops.add(drop)

  let unanswer: (() => void) | undefined
  let boundTo: BodyPeers | undefined

  const ensureAnswered = (): BodyPeers | undefined => {
    const peers = peersOf()
    if (peers !== boundTo) {
      unanswer?.()
      unanswer = undefined
      boundTo = peers
      if (peers !== undefined) {
        unanswer = peers.answer(topic, async raw => {
          const asking = here.unpackAsking ? here.unpackAsking(raw) : (raw as A)
          if (asking === undefined) throw new TypeError(`${topic}: malformed asking`)
          const local = await here.answer(asking)
          if (local === ABSENT) return { kind: 'absent' } satisfies WireReply
          return {
            kind: 'answered',
            answer: here.packAnswer ? here.packAnswer(local) : local,
          } satisfies WireReply
        })
      }
    }
    return peers
  }

  ensureAnswered()

  return {
    async ask(asking: A): Promise<Asked<R>> {
      const peers = ensureAnswered()
      const unit = of(asking)
      const pinnedElsewhere =
        peers !== undefined &&
        unit.kind === 'slot' &&
        unit.tenant === undefined &&
        unit.slot !== peers.self
      if (!pinnedElsewhere) {
        const local = await here.answer(asking)
        if (local !== ABSENT) {
          return { kind: 'answered', answer: local }
        }
      }
      if (peers === undefined) {
        return { kind: 'absent' }
      }
      const target = await resolveOwner(peers, unit)
      if (target.kind === 'localOrUnheld') return { kind: 'absent' }
      if (target.kind === 'unavailable') return target
      const payload = here.packAsking ? here.packAsking(asking) : asking
      const told = await peers
        .ask(target.owner, topic, payload)
        .catch((error: unknown): AskAnswer => ({
          kind: 'unknown',
          diagnostic: error instanceof Error ? error.message : String(error),
        }))
      return decodeWireReply(told, here.read)
    },
    withdraw(): void {
      drops.delete(drop)
      unanswer?.()
      unanswer = undefined
      boundTo = undefined
    },
  }
}
