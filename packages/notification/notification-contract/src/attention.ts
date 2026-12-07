import { z } from 'zod'
import type { Instant, Scope } from './values.ts'

export type AttentionStrategy = Readonly<{
  kind: string
  params: unknown
  revision: number
  /** When it was switched to: the deadlines of what was pending then count from here. */
  since: Instant
}>

export type StrategyChoice = Readonly<{ kind: string; params: unknown }> | null
export type StrategyRecord = Readonly<{ chosen: StrategyChoice; revision: number; since: Instant }>
export type StrategyReading = Readonly<{
  chosen: StrategyChoice
  effective: AttentionStrategy
  focus: boolean
  ceiling: WakeCeiling | null
  failure: StrategyFailure | null
}>

export type StrategyFailure = Readonly<{ kind: string; reason: string; at: Instant }>

export type PendingNotification = Readonly<{
  id: string
  level: 'strong' | 'weak'
  source: string
  type: string
  attributes: Readonly<Record<string, string>>
  acceptedAt: Instant
  batch: string
  replaceKey: string | null
  named: boolean
  subscribed: Scope | null
  remindedAt: Instant | null
}>

export type RecipientSituation =
  | Readonly<{ kind: 'agent'; running: boolean | 'unknown' }>
  | Readonly<{ kind: 'person'; focus: boolean }>

export type StrategyView = Readonly<{
  now: Instant
  pending: readonly PendingNotification[]
  situation: RecipientSituation
  lastUnitAt: Instant | null
  params: unknown
  zone: string | null
  recentUnits: readonly Instant[]
}>

/** `askAgainAt` null: ask again only when something changes. */
export type StrategyAnswer = Readonly<{ remind: readonly string[]; askAgainAt: Instant | null }>

export type Batch = Readonly<{ name: string; boundMs: number }>
export type WakeCeiling = Readonly<{ windowMs: number; max: number }>
export const wakeCeilingSchema = z.strictObject({
  windowMs: z.number().int().min(60_000),
  max: z.number().int().min(1).max(64),
}) satisfies z.ZodType<WakeCeiling>
export type StrategyValidation =
  | Readonly<{ kind: 'usable' }>
  | Readonly<{ kind: 'refused'; reason: string }>

/** One item of the point `notification.strategies`. Every function is pure: no model, no clock, no outside call. */
export interface StrategyKind {
  readonly title: string
  batches(params: unknown): readonly Batch[] | null
  batchOf(params: unknown, entry: Omit<PendingNotification, 'batch'>): string
  validate(params: unknown, ceiling: WakeCeiling | null): StrategyValidation
  plan(view: StrategyView): StrategyAnswer
  usesZone?(params: unknown): boolean
  wakesWithin?(params: unknown, windowMs: number): number
}

type MaybeAsync<F> = F extends (...args: infer A) => infer R ? (...args: A) => R | Promise<R> : F
export type HostedStrategyKind = Readonly<{
  title: string
  batches: MaybeAsync<StrategyKind['batches']>
  batchOf: MaybeAsync<StrategyKind['batchOf']>
  validate: MaybeAsync<StrategyKind['validate']>
  plan: MaybeAsync<StrategyKind['plan']>
  usesZone?: MaybeAsync<NonNullable<StrategyKind['usesZone']>>
  wakesWithin?: MaybeAsync<NonNullable<StrategyKind['wakesWithin']>>
}>

export function boundsHold(batches: readonly Batch[], ceiling: WakeCeiling | null): boolean {
  return ceiling === null || batches.every(batch => batch.boundMs >= ceiling.windowMs)
}

const ms = (instant: Instant): number => Date.parse(instant)
const at = (value: number): Instant => new Date(value).toISOString() as Instant

export type Due = Readonly<{ id: string; deadline: Instant }>

/** The latest of its arrival, the switch and its last unit, plus the reminder bound of its batch. */
export function deadlineOf(
  entry: Pick<PendingNotification, 'acceptedAt' | 'batch'> &
    Partial<Pick<PendingNotification, 'remindedAt'>>,
  strategy: Pick<AttentionStrategy, 'since'>,
  batches: readonly Batch[],
): Instant | null {
  const batch = batches.find(each => each.name === entry.batch)
  if (batch === undefined) return null
  const from = Math.max(
    ms(entry.acceptedAt),
    ms(strategy.since),
    ms(entry.remindedAt ?? entry.acceptedAt),
  )
  return at(from + batch.boundMs)
}

/** The earliest instant a unit may form: now, unless the window already holds `max` units. */
export function nextAllowed(
  now: Instant,
  ceiling: WakeCeiling | null,
  unitsInWindow: readonly Instant[],
): Instant {
  if (ceiling === null) return now
  const inside = unitsInWindow
    .map(ms)
    .filter(time => time > ms(now) - ceiling.windowMs)
    .sort((a, b) => a - b)
  if (inside.length < ceiling.max) return now
  return at((inside[inside.length - ceiling.max] ?? ms(now)) + ceiling.windowMs)
}

export type HostDecision = Readonly<{ form: readonly string[] | null; lookAt: Instant | null }>

const earliest = (instants: readonly (Instant | null)[]): Instant | null =>
  instants.filter((each): each is Instant => each !== null).sort()[0] ?? null

/** What the host does whatever the kind answered: force at a deadline, keep the wake ceiling, take along what would expire. While the ceiling blocks, nothing forms before the next allowed wake, so that is when it looks again. */
export function hostDecision(
  input: Readonly<{
    now: Instant
    due: readonly Due[]
    ceiling: WakeCeiling | null
    unitsInWindow: readonly Instant[]
    answer: StrategyAnswer
  }>,
): HostDecision {
  const { now, due, ceiling, unitsInWindow, answer } = input
  if (due.length === 0) return { form: null, lookAt: null }
  const allowed = nextAllowed(now, ceiling, unitsInWindow)
  const reached = due.filter(each => each.deadline <= now).map(each => each.id)
  const asked = answer.remind.filter(id => due.some(each => each.id === id))
  const wanted = [...new Set([...reached, ...asked])]
  const soonest = earliest(due.map(each => each.deadline))
  if (allowed > now) return { form: null, lookAt: allowed }
  if (wanted.length === 0) return { form: null, lookAt: earliest([answer.askAgainAt, soonest]) }
  const after = nextAllowed(now, ceiling, [...unitsInWindow, now])
  const alongside = due.filter(each => each.deadline < after).map(each => each.id)
  const members = [...new Set([...wanted, ...alongside])]
  const left = due.filter(each => !members.includes(each.id)).map(each => each.deadline)
  return { form: members, lookAt: earliest([answer.askAgainAt, earliest(left)]) }
}

export type StrategyLookup =
  | Readonly<{ kind: 'registered'; strategy: HostedStrategyKind }>
  | Readonly<{ kind: 'absent' }>

const STRATEGY_FUNCTIONS = ['batches', 'batchOf', 'validate', 'plan'] as const

export function strategyProblem(item: unknown): string | null {
  if (typeof item !== 'object' || item === null) return 'not a strategy kind: not an object'
  const shaped = item as Record<string, unknown>
  if (typeof shaped['title'] !== 'string') return 'not a strategy kind: no title'
  const missing = STRATEGY_FUNCTIONS.filter(name => typeof shaped[name] !== 'function')
  return missing.length === 0 ? null : `not a strategy kind: no ${missing.join(', ')}`
}
