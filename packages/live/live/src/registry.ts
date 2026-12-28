import { randomBytes } from 'node:crypto'
import {
  EMPTY_BOOK,
  FRONT_OVER,
  decide,
  findLeg,
  followIn,
  latestLeg,
  forget,
  offerTarget,
  openLeg,
  recognizeLeg,
  record,
  viewOf,
  type CallInput,
  type FrontPort,
  type HandshakeReply,
  type Leg,
  type LegBook,
  type LegChange,
  type LegDecision,
  type LegEffect,
  type LegOperation,
  type LegRef,
  type LegReply,
  type LiveLegs,
  type LoginRef,
  type OfferInput,
  type OfferReply,
  type RecognizeInput,
  type SessionId,
  type SubscribeReply,
  type TakeReply,
  type TenantId,
  type Unavailable,
  type UpstreamCause,
} from '@omne-harness/live-contract'

export const LEG_EXPIRY_MS = 30_000
export const FRONT_AGAIN_MS = 1000
export const ENDED_LEG_RETENTION_MS = 30_000
export const DEFAULT_LEG_POLICY: LegPolicy = {
  expiryMs: LEG_EXPIRY_MS,
  endedRetentionMs: ENDED_LEG_RETENTION_MS,
}

export type LegPolicy = Readonly<{ expiryMs: number; endedRetentionMs: number }>
export type LegTimers = Readonly<{ after(ms: number, run: () => void): () => void }>

export const SYSTEM_TIMERS: LegTimers = {
  after(ms, run) {
    const handle = setTimeout(run, ms)
    handle.unref()
    return () => clearTimeout(handle)
  },
}

export type LegRegistryOptions = Readonly<{
  front: FrontPort
  timers?: LegTimers
  policy?: LegPolicy
  /** Told of each new leg with the sources its offer chose, and of each leg as it changes. */
  watch?: LegWatch
}>

export type LegWatch = Readonly<{
  offered(leg: LegRef, login: LoginRef, sources: readonly string[] | undefined): void
  changed(leg: Leg): void
}>

type Listener = Readonly<{ login: LoginRef; listener: (change: LegChange) => void }>
type Settled = Readonly<{ kind: 'leg'; leg: Leg }> | Exclude<HandshakeReply, { kind: 'done' }>

const UNAVAILABLE: Unavailable = { kind: 'unavailable' }

export class LegRegistry implements LiveLegs {
  readonly #front: FrontPort
  readonly #timers: LegTimers
  readonly #policy: LegPolicy
  readonly #watch: LegWatch | undefined
  #book: LegBook = EMPTY_BOOK
  #disposed = false
  readonly #expiries = new Map<string, () => void>()
  readonly #drops = new Map<string, () => void>()
  readonly #again = new Map<string, () => void>()
  readonly #listeners = new Map<string, Set<Listener>>()

  constructor(options: LegRegistryOptions) {
    this.#front = options.front
    this.#timers = options.timers ?? SYSTEM_TIMERS
    this.#policy = options.policy ?? DEFAULT_LEG_POLICY
    this.#watch = options.watch
  }

  async offer(input: OfferInput): Promise<OfferReply> {
    if (this.#disposed) return UNAVAILABLE
    const fresh: LegRef = {
      tenant: input.tenant,
      session: input.session,
      leg: randomBytes(18).toString('base64url'),
    }
    const operation = { op: 'offer', ...input, fresh } as const
    const target = offerTarget(this.#book, input)
    const decision = target === undefined ? openLeg(operation) : decide(target, operation)
    if (decision.kind === 'refuse') return { kind: 'refused', reason: decision.reason }
    if (decision.kind === 'idempotent') return { kind: 'leg', view: viewOf(decision.leg) }
    if (decision.kind === 'unreachable') return { kind: 'refused', reason: 'unreachable' }
    this.#watch?.offered(fresh, input.login, input.sources)
    await this.#apply(decision)
    return this.#viewReply(fresh)
  }

  async recognize(input: RecognizeInput): Promise<LegReply | Unavailable> {
    const leg = this.#disposed ? undefined : recognizeLeg(this.#book, input)
    return leg === undefined ? UNAVAILABLE : { kind: 'leg', view: viewOf(leg) }
  }

  async leave(input: Readonly<{ tenant: TenantId; leg: LegRef }>): Promise<LegReply | Unavailable> {
    const leg = this.#find(input.leg, input.tenant)
    if (leg === undefined) return UNAVAILABLE
    void this.#apply(decide(leg, { op: 'leave' }))
    return this.#viewReply(leg.ref)
  }

  async lose(input: Readonly<{ tenant: TenantId; leg: LegRef }>): Promise<LegReply | Unavailable> {
    const leg = this.#find(input.leg, input.tenant)
    if (leg === undefined) return UNAVAILABLE
    void this.#apply(decide(leg, { op: 'runtime-lost' }))
    return this.#viewReply(leg.ref)
  }

  subscribe(
    input: Readonly<{ tenant: TenantId; login: LoginRef; leg: LegRef }>,
    listener: (change: LegChange) => void,
  ): SubscribeReply {
    const leg = this.#find(input.leg, input.tenant)
    if (leg === undefined) return UNAVAILABLE
    const entry: Listener = { login: input.login, listener }
    const set = this.#listeners.get(leg.ref.leg) ?? new Set()
    set.add(entry)
    this.#listeners.set(leg.ref.leg, set)
    if (leg.phase.state === 'connected' && leg.login === input.login)
      listener({ kind: 'answer', leg: leg.ref, answer: leg.phase.answer })
    listener({ kind: 'changed', view: viewOf(leg) })
    return { kind: 'subscribed', stop: () => set.delete(entry) }
  }

  async take(input: CallInput): Promise<TakeReply> {
    const settled = this.#handshake(input, { op: 'take', call: input.call })
    if (settled.kind !== 'leg') return settled
    return { kind: 'offer', offer: settled.leg.offer }
  }

  async answer(input: CallInput & Readonly<{ answer: string }>): Promise<HandshakeReply> {
    return this.#done(
      this.#handshake(input, { op: 'answer', call: input.call, answer: input.answer }),
    )
  }

  async notOpened(input: CallInput & Readonly<{ cause: UpstreamCause }>): Promise<HandshakeReply> {
    return this.#done(
      this.#handshake(input, { op: 'not-opened', call: input.call, cause: input.cause }),
    )
  }

  async closed(input: CallInput & Readonly<{ outcome: string }>): Promise<HandshakeReply> {
    return this.#done(
      this.#handshake(input, { op: 'call-closed', call: input.call, outcome: input.outcome }),
    )
  }

  /** Ends every leg that has not ended with `runtime-lost`; afterwards every entry answers unavailable. */
  dispose(): void {
    if (this.#disposed) return
    for (const leg of this.#book.legs.values())
      void this.#apply(decide(leg, { op: 'runtime-lost' }))
    this.#disposed = true
    const timers = [this.#expiries, this.#drops, this.#again]
    for (const kept of timers) for (const cancel of kept.values()) cancel()
    for (const kept of timers) kept.clear()
    this.#listeners.clear()
    this.#book = EMPTY_BOOK
  }

  #find(ref: LegRef, tenant: TenantId): Leg | undefined {
    return this.#disposed ? undefined : findLeg(this.#book, ref, tenant)
  }

  #viewReply(ref: LegRef): LegReply | Unavailable {
    const leg = this.#book.legs.get(ref.leg)
    return leg === undefined ? UNAVAILABLE : { kind: 'leg', view: viewOf(leg) }
  }

  #handshake(input: CallInput, operation: LegOperation): Settled {
    const found = this.#find(input.leg, input.tenant)
    if (found === undefined) return UNAVAILABLE
    const leg = followIn(this.#book, found)
    const decision = decide(leg, operation)
    if (decision.kind === 'refuse') return { kind: 'refused', reason: decision.reason }
    if (decision.kind === 'unreachable') return { kind: 'refused', reason: 'unreachable' }
    if (decision.kind === 'execute') void this.#apply(decision)
    return { kind: 'leg', leg }
  }

  #done(settled: Settled): HandshakeReply {
    return settled.kind === 'leg' ? { kind: 'done' } : settled
  }

  #apply(decision: LegDecision): Promise<void> {
    if (decision.kind !== 'execute') return Promise.resolve()
    this.#book = record(this.#book, decision.legs)
    for (const leg of decision.legs) if (leg.phase.state === 'ended') this.#retain(leg.ref)
    for (const leg of decision.legs) this.#watch?.changed(leg)
    const deliveries: Promise<void>[] = []
    for (const effect of decision.effects) {
      const delivery = this.#effect(effect)
      if (delivery !== undefined) deliveries.push(delivery)
    }
    return Promise.all(deliveries).then(() => undefined)
  }

  #effect(effect: LegEffect): Promise<void> | undefined {
    switch (effect.effect) {
      case 'arm-expiry': {
        const { leg } = effect
        const cancel = this.#timers.after(this.#policy.expiryMs, () => {
          this.#expiries.delete(leg.leg)
          const now = this.#book.legs.get(leg.leg)
          if (now !== undefined) void this.#apply(decide(now, { op: 'expire' }))
        })
        this.#expiries.set(leg.leg, cancel)
        return undefined
      }
      case 'cancel-expiry':
        this.#expiries.get(effect.leg.leg)?.()
        this.#expiries.delete(effect.leg.leg)
        return undefined
      case 'push-answer':
        for (const each of this.#listeners.get(effect.leg.leg) ?? [])
          if (each.login === effect.login)
            each.listener({ kind: 'answer', leg: effect.leg, answer: effect.answer })
        return undefined
      case 'announce':
        for (const each of this.#listeners.get(effect.view.leg.leg) ?? [])
          each.listener({ kind: 'changed', view: effect.view })
        return undefined
      case 'open-front':
        return this.#open(effect.leg, effect.login)
    }
  }

  async #open(leg: LegRef, login: LoginRef): Promise<void> {
    const { tenant, session } = leg
    const reply = await this.#front({ tenant, session, login, leg }).catch(
      () => ({ kind: 'again' }) as const,
    )
    const now = this.#standing(leg)
    if (reply.kind === 'again' && now?.phase.state === 'ready') this.#openAgain(leg, login)
    if (reply.kind === 'refused' && now !== undefined)
      await this.#apply(decide(now, { op: 'session-refused', reason: reply.reason }))
  }

  /** The leg as it is now, or the one that took its place. */
  #standing(leg: LegRef): Leg | undefined {
    const original = this.#disposed ? undefined : this.#book.legs.get(leg.leg)
    return original === undefined ? undefined : followIn(this.#book, original)
  }

  #openAgain(leg: LegRef, login: LoginRef): void {
    this.#again.get(leg.leg)?.()
    const cancel = this.#timers.after(FRONT_AGAIN_MS, () => {
      this.#again.delete(leg.leg)
      if (this.#standing(leg)?.phase.state === 'ready') void this.#open(leg, login)
    })
    this.#again.set(leg.leg, cancel)
  }

  holds(tenant: TenantId, session: SessionId): boolean {
    const latest = latestLeg(this.#book, { tenant, session })
    return !this.#disposed && latest !== undefined && latest.phase.state !== 'ended'
  }

  /** The front of a call ended: with nothing left to take it, an offer no call took ends now. Answers whether it did. */
  frontOver({
    tenant,
    session,
    front,
  }: Readonly<{ tenant: TenantId; session: SessionId; front: string }>): boolean {
    const latest = latestLeg(this.#book, { tenant, session })
    if (latest?.front !== front || latest.phase.state !== 'ready') return false
    void this.#apply(decide(latest, { op: 'session-refused', reason: FRONT_OVER }))
    return true
  }

  /** The session can go on with nothing: a call with it has nobody to hand work to. */
  sessionLost(tenant: TenantId, session: SessionId): void {
    const latest = latestLeg(this.#book, { tenant, session })
    if (latest !== undefined) void this.#apply(decide(latest, { op: 'runtime-lost' }))
  }

  #retain(ref: LegRef): void {
    if (this.#drops.has(ref.leg)) return
    const cancel = this.#timers.after(this.#policy.endedRetentionMs, () => {
      this.#drops.delete(ref.leg)
      this.#listeners.delete(ref.leg)
      this.#book = forget(this.#book, ref)
    })
    this.#drops.set(ref.leg, cancel)
  }
}
