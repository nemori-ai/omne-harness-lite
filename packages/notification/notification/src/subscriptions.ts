import {
  decideSubscription,
  effectiveStrategy,
  findEventType,
  parseWith,
  recipientKey,
  recipientRefSchema,
  sameRecipient,
  subscriptionChangeSchema,
  subscriptionKeySchema,
  wakeCeilingSchema,
  type Beat,
  type BeatRefusal,
  type CallContext,
  type Creator,
  type EventTypeDeclaration,
  type NotificationSubscriptions,
  type ParseRefusal,
  type RecipientRef,
  type StrategyChoice,
  type StrategyReading,
  type StrategyRefusal,
  type Subscription,
  type SubscriptionChange,
  type SubscriptionDecision,
  type SubscriptionKey,
  type TenantId,
  type WakeCeiling,
} from '@omne-harness/notification-contract'
import { ask, type Clock, type NotificationAuthority, type SubscriptionCreators } from './ports.ts'
import { minutesOf } from './delivery.ts'
import { admitScope, SCOPE_ADMIT_TIMEOUT_MS } from './scope-admission.ts'
import type { NotificationSources, NotificationStrategies } from './registries.ts'
import type { NotificationStore, StoreAnswer } from './store.ts'
import type { SubscribeResult } from './transactions/subscribe.ts'
import { notWritten, UNAVAILABLE } from './not-written.ts'
import type { RecipientDefaults } from './transactions/destinations.ts'

export type SubscriptionsDependencies = Readonly<{
  authority: NotificationAuthority
  store: NotificationStore
  sources: NotificationSources
  creators: SubscriptionCreators
  clock: Clock
  defaults: RecipientDefaults
  /** The interval a beat may take, in minutes. */
  beatRange: Readonly<{ min: number; max: number }>
  strategies?: NotificationStrategies
  defaultBeatMinutes?: number | null
  changed?: (tenant: TenantId) => void
  admitTimeoutMs?: number
}>

const refuse = <const R>(reason: R) => ({ kind: 'refused', reason }) as const
type Blocked = typeof UNAVAILABLE | ReturnType<typeof refuse<'not-permitted'>>

function afterWrite(answer: StoreAnswer<SubscribeResult>): Blocked | { kind: 'unknown' } | null {
  if (answer.kind === 'unknown') return { kind: 'unknown' }
  if (answer.kind === 'rolled-back') return notWritten(answer)
  return answer.value.kind === 'stale' ? UNAVAILABLE : null
}

function finishedWrite<T>(
  deps: SubscriptionsDependencies,
  tenant: TenantId,
  answer: StoreAnswer<SubscribeResult>,
  value: T,
) {
  const failed = afterWrite(answer)
  if (failed !== null) return failed
  deps.changed?.(tenant)
  return { kind: 'done' as const, recalled: false, value }
}

function declaredType(
  sources: NotificationSources,
  key: SubscriptionKey,
  tenant: TenantId,
): EventTypeDeclaration | null {
  try {
    const source = sources.lookup(key.source, tenant)
    return source.kind === 'registered' ? findEventType(source.declaration, key.type) : null
  } catch {
    return null
  }
}

/** Only the owner sets a beat, and only within the governed range. */
function beatRefusal(
  deps: SubscriptionsDependencies,
  ctx: CallContext,
  beat: Beat,
): BeatRefusal | null {
  if (!validBeat(beat)) return 'invalid-request'
  if (ctx.actor.kind !== 'owner') return 'not-permitted'
  const { min, max } = deps.beatRange
  return beat.kind === 'every' && (beat.minutes < min || beat.minutes > max) ? 'out-of-range' : null
}

/** Null: something the decision needs cannot be read right now. */
function decide(
  deps: SubscriptionsDependencies,
  ctx: CallContext,
  change: SubscriptionChange,
  current: Subscription | null,
  creator: Creator,
): SubscriptionDecision | null {
  const declared = declaredType(deps.sources, change, ctx.tenant)
  const { actor } = ctx
  if (declared === null || actor.kind === 'system') return null
  try {
    return decideSubscription({
      change,
      current,
      actor,
      creator,
      declared,
      now: deps.clock.now(),
    })
  } catch {
    return null
  }
}

export function createSubscriptions(deps: SubscriptionsDependencies): NotificationSubscriptions {
  async function gate(
    ctx: CallContext,
    kind: 'subscribe-for' | 'read-inbox' | 'configure-attention',
    recipient: RecipientRef,
  ): Promise<Blocked | null> {
    const answer = await ask(deps.authority, ctx, { kind, recipient })
    if (answer === 'denied') return refuse('not-permitted')
    return answer === 'unavailable' ? UNAVAILABLE : null
  }

  /** Who acts in the context; one that cannot be named, or a port that throws, is null. */
  async function creatorOf(ctx: CallContext): Promise<Creator | null> {
    try {
      return await deps.creators.creatorOf(ctx)
    } catch {
      return null
    }
  }

  return {
    async set(ctx, input) {
      const parsed = parseWith(subscriptionChangeSchema, input)
      if ('refused' in parsed) return refuse(parseRefusal(parsed.refused))
      const change = parsed.ok
      const { level, note, term, ...key } = change
      const blocked = await gate(ctx, 'subscribe-for', change.recipient)
      if (blocked !== null) return blocked
      const current = await deps.store.subscription(ctx.tenant, key)
      if (current.kind === 'unavailable') return UNAVAILABLE
      const creator = await creatorOf(ctx)
      if (creator === null) return UNAVAILABLE
      const decided = decide(deps, ctx, change, current.value, creator)
      if (decided === null) return UNAVAILABLE
      if (decided.kind === 'recalled')
        return { kind: 'done', recalled: true, value: decided.current }
      if (decided.kind !== 'set') return decided
      const timeout = deps.admitTimeoutMs ?? SCOPE_ADMIT_TIMEOUT_MS
      const admitted = await admitScope(deps.sources, change, ctx.tenant, timeout)
      if (admitted === 'closed') return refuse('scope-closed')
      if (admitted === 'unavailable') return UNAVAILABLE
      const next = { ...key, level, note, term, creator: decided.creator, expired: false }
      const scoped = admitted === 'open' ? { scoped: { now: deps.clock.now() } } : {}
      const command = { key, expected: current.value, next, defaults: deps.defaults, ...scoped }
      const answer = await deps.store.subscribe(ctx.tenant, command)
      if (answer.kind === 'committed' && answer.value.kind === 'scope-closed')
        return refuse('scope-closed')
      return finishedWrite(deps, ctx.tenant, answer, next)
    },

    async remove(ctx, input) {
      const parsed = parseWith(subscriptionKeySchema, input)
      if ('refused' in parsed) return refuse(keyRefusal(parsed.refused))
      const key = parsed.ok
      if (!isOwn(ctx, key.recipient)) return refuse('not-own-recipient')
      const blocked = await gate(ctx, 'subscribe-for', key.recipient)
      if (blocked !== null) return blocked
      const current = await deps.store.subscription(ctx.tenant, key)
      if (current.kind === 'unavailable') return UNAVAILABLE
      if (current.value === null) return { kind: 'done', recalled: true, value: null }
      const command = { key, expected: current.value, next: null, defaults: deps.defaults }
      return finishedWrite(deps, ctx.tenant, await deps.store.subscribe(ctx.tenant, command), null)
    },

    async list(ctx, input) {
      const recipient = parseWith(recipientRefSchema, input)
      if ('refused' in recipient) return refuse('invalid-request')
      const blocked = await gate(ctx, 'read-inbox', recipient.ok)
      if (blocked !== null) return blocked
      const read = await deps.store.subscriptions(ctx.tenant, recipient.ok)
      if (read.kind === 'unavailable') return UNAVAILABLE
      return { kind: 'done', recalled: false, value: read.value }
    },

    listTenant: ctx => tenantSubscriptions(deps, ctx),

    async beat(ctx, input) {
      const recipient = parseWith(recipientRefSchema, input)
      if ('refused' in recipient) return refuse('invalid-request')
      const blocked = await gate(ctx, 'read-inbox', recipient.ok)
      if (blocked !== null) return blocked
      const read = await deps.store.beat(ctx.tenant, recipient.ok)
      if (read.kind === 'unavailable') return UNAVAILABLE
      return { kind: 'done', recalled: false, value: read.value }
    },

    async setBeat(ctx, input, beat) {
      const recipient = parseWith(recipientRefSchema, input)
      if ('refused' in recipient) return refuse('invalid-request')
      const refusal = beatRefusal(deps, ctx, beat)
      if (refusal !== null) return refuse(refusal)
      const blocked = await gate(ctx, 'subscribe-for', recipient.ok)
      if (blocked !== null) return blocked
      const current = await deps.store.beat(ctx.tenant, recipient.ok)
      if (current.kind === 'unavailable') return UNAVAILABLE
      if (sameBeat(current.value, beat)) return { kind: 'done', recalled: true, value: beat }
      const answer = await deps.store.setBeat(ctx.tenant, { recipient: recipient.ok, beat })
      if (answer.kind === 'unknown') return { kind: 'unknown' }
      if (answer.kind === 'rolled-back') return notWritten(answer)
      deps.changed?.(ctx.tenant)
      return { kind: 'done', recalled: false, value: beat }
    },

    ...strategyMethods(deps, gate),
  }
}

async function tenantSubscriptions(
  deps: SubscriptionsDependencies,
  ctx: CallContext,
): ReturnType<NotificationSubscriptions['listTenant']> {
  if (ctx.actor.kind !== 'owner') return refuse('not-permitted')
  const read = await deps.store.tenantSubscriptions(ctx.tenant)
  if (read.kind === 'unavailable') return UNAVAILABLE
  const recipients = new Map(
    read.value.map(({ recipient }) => [recipientKey(recipient), recipient]),
  )
  const answers = await Promise.all(
    [...recipients].map(async ([key, recipient]) => {
      const answer = await ask(deps.authority, ctx, { kind: 'subscribe-for', recipient })
      return [key, answer] as const
    }),
  )
  if (answers.some(([, answer]) => answer === 'unavailable')) return UNAVAILABLE
  const allowed = new Set(answers.filter(([, a]) => a === 'allowed').map(([key]) => key))
  const value = read.value.filter(({ recipient }) => allowed.has(recipientKey(recipient)))
  return { kind: 'done', recalled: false, value }
}

type Gate = (
  ctx: CallContext,
  kind: 'subscribe-for' | 'read-inbox' | 'configure-attention',
  recipient: RecipientRef,
) => Promise<Blocked | null>

/** The record and what it comes to under the recipient's beat now. Null: either cannot be read. */
async function reading(deps: SubscriptionsDependencies, ctx: CallContext, recipient: RecipientRef) {
  const facts = await deps.store.attention(ctx.tenant, recipient, [], 0)
  const beat = await deps.store.beat(ctx.tenant, recipient)
  if (facts.kind === 'unavailable' || beat.kind === 'unavailable') return null
  const minutes = minutesOf(beat.value, deps.defaultBeatMinutes ?? null)
  const { strategy: record, focus, ceiling, failure } = facts.value
  return { record, minutes, focus, ceiling, failure }
}

type Read = NonNullable<Awaited<ReturnType<typeof reading>>>

async function choiceRefusal(
  deps: SubscriptionsDependencies,
  ctx: CallContext,
  chosen: StrategyChoice,
  ceiling: WakeCeiling | null,
): Promise<StrategyRefusal | null> {
  if (chosen === null) return null
  const found = deps.strategies?.lookup(chosen.kind, ctx.tenant)
  if (found?.kind !== 'registered') return 'unknown-kind'
  try {
    const checked = await found.strategy.validate(chosen.params, ceiling)
    if (checked.kind === 'refused') return { kind: 'not-usable', why: checked.reason }
    if (ctx.actor.kind !== 'agent' || ceiling === null) return null
    const wakes = (await found.strategy.wakesWithin?.(chosen.params, ceiling.windowMs)) ?? Infinity
    return wakes > ceiling.max ? { kind: 'over-ceiling', ceiling } : null
  } catch (error) {
    return { kind: 'not-usable', why: error instanceof Error ? error.message : String(error) }
  }
}

async function shorterBatch(
  deps: SubscriptionsDependencies,
  ctx: CallContext,
  chosen: StrategyChoice,
  ceiling: WakeCeiling | null,
): Promise<string | null> {
  if (chosen === null || ceiling === null) return null
  const found = deps.strategies?.lookup(chosen.kind, ctx.tenant)
  if (found?.kind !== 'registered') return null
  try {
    const batches = (await found.strategy.batches(chosen.params)) ?? []
    return batches.find(batch => batch.boundMs < ceiling.windowMs)?.name ?? null
  } catch {
    return null
  }
}

function strategyMethods(
  deps: SubscriptionsDependencies,
  gate: Gate,
): Pick<NotificationSubscriptions, 'strategy' | 'setStrategy' | 'setFocus' | 'setCeiling'> {
  const locks = new Map<string, Promise<unknown>>()
  const serial = <T>(
    tenant: CallContext['tenant'],
    recipient: RecipientRef,
    run: () => Promise<T>,
  ): Promise<T> => {
    const key = JSON.stringify([tenant, recipient])
    const prev = locks.get(key) ?? Promise.resolve()
    const next = prev.then(run, run)
    const tail = next.catch(() => undefined)
    locks.set(key, tail)
    void tail.then(() => {
      if (locks.get(key) === tail) locks.delete(key)
    })
    return next
  }

  async function settable(ctx: CallContext, input: RecipientRef) {
    const recipient = parseWith(recipientRefSchema, input)
    if ('refused' in recipient) return { stop: refuse('invalid-request') } as const
    const blocked = await gate(ctx, 'configure-attention', recipient.ok)
    return blocked === null ? ({ recipient: recipient.ok } as const) : ({ stop: blocked } as const)
  }

  return {
    async strategy(ctx, input) {
      const recipient = parseWith(recipientRefSchema, input)
      if ('refused' in recipient) return refuse('invalid-request')
      const blocked = await gate(ctx, 'configure-attention', recipient.ok)
      if (blocked !== null) return blocked
      const read = await reading(deps, ctx, recipient.ok)
      if (read === null) return UNAVAILABLE
      return { kind: 'done', recalled: false, value: readingOf(read) }
    },

    async setStrategy(ctx, input, chosen) {
      const settled = await settable(ctx, input)
      if ('stop' in settled) return settled.stop
      const { recipient } = settled
      return serial(ctx.tenant, recipient, async () => {
        const current = await reading(deps, ctx, recipient)
        if (current === null) return UNAVAILABLE
        const refusal = await choiceRefusal(deps, ctx, chosen, current.ceiling)
        if (refusal !== null) return refuse(refusal)
        if (sameChoice(current.record?.chosen ?? null, chosen))
          return { kind: 'done', recalled: true, value: readingOf(current) }
        const command = { recipient, chosen, at: deps.clock.now() }
        const answer = await deps.store.setStrategy(ctx.tenant, command)
        if (answer.kind === 'unknown') return { kind: 'unknown' }
        if (answer.kind === 'rolled-back') return notWritten(answer)
        deps.changed?.(ctx.tenant)
        return {
          kind: 'done',
          recalled: false,
          value: readingOf({ ...current, record: answer.value, failure: null }),
        }
      })
    },

    async setFocus(ctx, input, on) {
      const settled = await settable(ctx, input)
      if ('stop' in settled) return settled.stop
      const { recipient } = settled
      if (recipient.kind !== 'person' || typeof on !== 'boolean') return refuse('invalid-request')
      const current = await reading(deps, ctx, recipient)
      if (current === null) return UNAVAILABLE
      if (current.focus === on) return { kind: 'done', recalled: true, value: readingOf(current) }
      const answer = await deps.store.setFocus(ctx.tenant, { recipient, on })
      if (answer.kind === 'unknown') return { kind: 'unknown' }
      if (answer.kind === 'rolled-back') return notWritten(answer)
      deps.changed?.(ctx.tenant)
      return { kind: 'done', recalled: false, value: readingOf({ ...current, focus: on }) }
    },

    async setCeiling(ctx, input, ceiling) {
      const recipient = ceiledRecipient(input, ceiling)
      if (recipient === null) return refuse('invalid-request')
      if (ctx.actor.kind !== 'owner') return refuse('not-permitted')
      const blocked = await gate(ctx, 'configure-attention', recipient)
      if (blocked !== null) return blocked
      return serial(ctx.tenant, recipient, async () => {
        const current = await reading(deps, ctx, recipient)
        if (current === null) return UNAVAILABLE
        const batch = await shorterBatch(deps, ctx, current.record?.chosen ?? null, ceiling)
        if (batch !== null) return refuse({ kind: 'bound-shorter', batch })
        if (sameCeiling(current.ceiling, ceiling))
          return { kind: 'done', recalled: true, value: readingOf(current) }
        const answer = await deps.store.setCeiling(ctx.tenant, { recipient, ceiling })
        if (answer.kind === 'unknown') return { kind: 'unknown' }
        if (answer.kind === 'rolled-back') return notWritten(answer)
        deps.changed?.(ctx.tenant)
        return { kind: 'done', recalled: false, value: readingOf({ ...current, ceiling }) }
      })
    },
  }
}

function ceiledRecipient(input: RecipientRef, ceiling: WakeCeiling | null): RecipientRef | null {
  const recipient = parseWith(recipientRefSchema, input)
  if ('refused' in recipient || recipient.ok.kind !== 'agent') return null
  return ceiling === null || wakeCeilingSchema.safeParse(ceiling).success ? recipient.ok : null
}

const sameCeiling = (a: WakeCeiling | null, b: WakeCeiling | null) =>
  a === null || b === null ? a === b : a.windowMs === b.windowMs && a.max === b.max

const readingOf = ({ record, minutes, focus, ceiling, failure }: Read): StrategyReading => ({
  chosen: record?.chosen ?? null,
  effective: effectiveStrategy(record, minutes, ceiling),
  focus,
  ceiling,
  failure,
})

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  const keys = Object.keys(value).sort()
  const record = value as Record<string, unknown>
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`
}

const sameChoice = (a: StrategyChoice, b: StrategyChoice) =>
  a === null || b === null
    ? a === b
    : a.kind === b.kind && canonical(a.params) === canonical(b.params)

function validBeat(beat: Beat): boolean {
  if (beat?.kind === 'default' || beat?.kind === 'off') return true
  return beat?.kind === 'every' && Number.isInteger(beat.minutes) && beat.minutes > 0
}

const keyRefusal = (refusal: ParseRefusal) =>
  refusal === 'invalid-scope' ? refusal : 'invalid-request'

/** The owner acts for any recipient of the tenant; an agent only for itself; a source of the system for none. */
const isOwn = (ctx: CallContext, recipient: RecipientRef) =>
  ctx.actor.kind === 'owner' ||
  (ctx.actor.kind === 'agent' && sameRecipient(ctx.actor.recipient, recipient))

const parseRefusal = (refusal: ParseRefusal) =>
  refusal === 'invalid-scope' || refusal === 'invalid-term' ? refusal : 'invalid-request'

const sameBeat = (a: Beat, b: Beat) =>
  a.kind === b.kind && (a.kind !== 'every' || (b.kind === 'every' && a.minutes === b.minutes))
