import {
  EMPTY_BOOK,
  findLeg,
  followIn,
  offerTarget,
  recognizeLeg,
  record,
  type LegBook,
} from '../book.ts'
import { decide, openLeg, type LegDecision, type LegEffect, type LegOperation } from '../decide.ts'
import type {
  CallInput,
  FrontPort,
  HandshakeReply,
  LegChange,
  LiveLegs,
  TakeReply,
  Unavailable,
} from '../legs.ts'
import { viewOf, type Leg, type LegRef, type LoginRef, type TenantId } from '../values.ts'

/** A registry that answers by the contract, with no timers: the test says when a leg expires and when the whole of it is lost. */
export type MemoryLegs = LiveLegs &
  Readonly<{
    expire(leg: LegRef): void
    dispose(): void
    legs(): readonly Leg[]
  }>

const UNAVAILABLE: Unavailable = { kind: 'unavailable' }

export function createMemoryLegs(front: FrontPort): MemoryLegs {
  let book: LegBook = EMPTY_BOOK
  let lost = false
  let minted = 0
  const listeners = new Map<
    string,
    Set<Readonly<{ login: LoginRef; tell(change: LegChange): void }>>
  >()
  const find = (ref: LegRef, tenant: TenantId) => (lost ? undefined : findLeg(book, ref, tenant))

  const listenersOf = (leg: LegRef) => listeners.get(leg.leg) ?? []
  const tell = (effect: LegEffect): void => {
    if (effect.effect === 'announce')
      for (const each of listenersOf(effect.view.leg))
        each.tell({ kind: 'changed', view: effect.view })
    if (effect.effect === 'push-answer')
      for (const each of listenersOf(effect.leg))
        if (each.login === effect.login)
          each.tell({ kind: 'answer', leg: effect.leg, answer: effect.answer })
  }
  const open = async ({ leg, login }: Extract<LegEffect, { effect: 'open-front' }>) => {
    const reply = await front({ tenant: leg.tenant, session: leg.session, login, leg })
    const now = book.legs.get(leg.leg)
    if (reply.kind === 'refused' && now !== undefined && !lost)
      await apply(decide(now, { op: 'session-refused', reason: reply.reason }))
  }
  const apply = async (decision: LegDecision): Promise<void> => {
    if (decision.kind !== 'execute') return
    book = record(book, decision.legs)
    const deliveries: Promise<void>[] = []
    for (const effect of decision.effects)
      if (effect.effect === 'open-front') deliveries.push(open(effect))
      else tell(effect)
    await Promise.all(deliveries)
  }

  const handshake = (input: CallInput, operation: LegOperation) => {
    const found = find(input.leg, input.tenant)
    if (found === undefined) return UNAVAILABLE
    const leg = followIn(book, found)
    const decision = decide(leg, operation)
    if (decision.kind === 'refuse') return { kind: 'refused', reason: decision.reason } as const
    if (decision.kind === 'unreachable') return { kind: 'refused', reason: 'unreachable' } as const
    void apply(decision)
    return { kind: 'leg', leg } as const
  }
  const done = (settled: ReturnType<typeof handshake>): HandshakeReply =>
    settled.kind === 'leg' ? { kind: 'done' } : settled
  const viewReply = (ref: LegRef) => {
    const leg = book.legs.get(ref.leg)
    return leg === undefined ? UNAVAILABLE : ({ kind: 'leg', view: viewOf(leg) } as const)
  }

  return {
    async offer(input) {
      if (lost) return UNAVAILABLE
      minted += 1
      const fresh = { tenant: input.tenant, session: input.session, leg: `leg-${String(minted)}` }
      const operation = { op: 'offer', ...input, fresh } as const
      const target = offerTarget(book, input)
      const decision = target === undefined ? openLeg(operation) : decide(target, operation)
      if (decision.kind === 'refuse') return { kind: 'refused', reason: decision.reason }
      if (decision.kind === 'idempotent') return { kind: 'leg', view: viewOf(decision.leg) }
      if (decision.kind === 'unreachable') return { kind: 'refused', reason: 'unreachable' }
      await apply(decision)
      return viewReply(fresh)
    },
    async recognize(input) {
      const leg = lost ? undefined : recognizeLeg(book, input)
      return leg === undefined ? UNAVAILABLE : { kind: 'leg', view: viewOf(leg) }
    },
    async leave(input) {
      const leg = find(input.leg, input.tenant)
      if (leg === undefined) return UNAVAILABLE
      void apply(decide(leg, { op: 'leave' }))
      return viewReply(leg.ref)
    },
    async lose(input) {
      const leg = find(input.leg, input.tenant)
      if (leg === undefined) return UNAVAILABLE
      void apply(decide(leg, { op: 'runtime-lost' }))
      return viewReply(leg.ref)
    },
    subscribe(input, tell) {
      const leg = find(input.leg, input.tenant)
      if (leg === undefined) return UNAVAILABLE
      const entry = { login: input.login, tell }
      const set = listeners.get(leg.ref.leg) ?? new Set()
      listeners.set(leg.ref.leg, set.add(entry))
      if (leg.phase.state === 'connected' && leg.login === input.login)
        tell({ kind: 'answer', leg: leg.ref, answer: leg.phase.answer })
      tell({ kind: 'changed', view: viewOf(leg) })
      return { kind: 'subscribed', stop: () => set.delete(entry) }
    },
    async take(input): Promise<TakeReply> {
      const settled = handshake(input, { op: 'take', call: input.call })
      return settled.kind === 'leg' ? { kind: 'offer', offer: settled.leg.offer } : settled
    },
    async answer(input) {
      return done(handshake(input, { op: 'answer', call: input.call, answer: input.answer }))
    },
    async notOpened(input) {
      return done(handshake(input, { op: 'not-opened', call: input.call, cause: input.cause }))
    },
    async closed(input) {
      return done(handshake(input, { op: 'call-closed', call: input.call, outcome: input.outcome }))
    },
    holds: (tenant, session) =>
      [...book.legs.values()].some(
        ({ ref, phase }) =>
          ref.tenant === tenant && ref.session === session && phase.state !== 'ended',
      ),
    expire(ref) {
      const leg = book.legs.get(ref.leg)
      if (leg !== undefined) void apply(decide(leg, { op: 'expire' }))
    },
    dispose() {
      for (const leg of book.legs.values()) void apply(decide(leg, { op: 'runtime-lost' }))
      lost = true
    },
    legs: () => [...book.legs.values()],
  }
}
