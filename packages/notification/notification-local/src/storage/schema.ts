import { z } from 'zod'
import {
  causeSchema,
  channelNameSchema,
  creatorSchema,
  eventFactsSchema,
  eventTypeNameSchema,
  instantSchema,
  levelSchema,
  locatorSchema,
  placeSchema,
  marksSchema,
  noteSchema,
  recipientRefSchema,
  filterSchema,
  scopeSchema,
  sendIdentitySchema,
  sourceNameSchema,
  termSchema,
  type Beat,
  type ClosedScope,
  type Destination,
  type NotificationRecord,
  type PullState,
  type StrategyRecord,
  type Subscription,
} from '@omne-harness/notification-contract'
import type { SendRecord, StoredUnit } from '@omne-harness/notification'

export const PARTICIPANT = 'notification.persistence'
export const PROTOCOL = 'notification-persistence/1'
export const HANDLER = 'notification.repository'
export const MIGRATION = { owner: PARTICIPANT, id: 'notification-1' }
export const TABLES = [
  'nt_sends',
  'nt_recipients',
  'nt_beats',
  'nt_notifications',
  'nt_subscriptions',
  'nt_destinations',
  'nt_units',
  'nt_reminders',
  'nt_counters',
]
export const MEMBERS_MIGRATION = { owner: PARTICIPANT, id: 'notification-2' }
export const MEMBERS_TABLE = 'nt_unit_members'
export const STRATEGY_MIGRATION = { owner: PARTICIPANT, id: 'notification-3' }
export const STRATEGIES_TABLE = 'nt_strategies'
export const FOCUS_TABLE = 'nt_focus'
export const CEILINGS_TABLE = 'nt_ceilings'
export const FAILURES_TABLE = 'nt_strategy_failures'
export const PULL_MIGRATION = { owner: PARTICIPANT, id: 'notification-4' }
export const PULLS_TABLE = 'nt_pulls'
export const FILTER_MIGRATION = { owner: PARTICIPANT, id: 'notification-5' }
/** Subscriptions keyed by their filter too; `nt_subscriptions` is empty from the fifth migration on. */
export const SUBSCRIPTIONS_TABLE = 'nt_subscriptions_v2'
export const CLOSED_MIGRATION = { owner: PARTICIPANT, id: 'notification-6' }
/** The scopes a source closed, keyed by source and scope in the tenant's domain. */
export const CLOSED_SCOPES_TABLE = 'nt_closed_scopes'
/** Rewrites the posts of agents, and what names their one old type, as the routine one. No table of its own. */
export const POST_TYPES_MIGRATION = { owner: PARTICIPANT, id: 'notification-7' }
export const ALL_TABLES = [
  ...TABLES,
  MEMBERS_TABLE,
  STRATEGIES_TABLE,
  FOCUS_TABLE,
  CEILINGS_TABLE,
  FAILURES_TABLE,
  PULLS_TABLE,
  SUBSCRIPTIONS_TABLE,
  CLOSED_SCOPES_TABLE,
]

export const sendRecordSchema = z.strictObject({
  identity: sendIdentitySchema,
  event: eventFactsSchema,
  external: z.boolean(),
  acceptedAt: instantSchema,
  recipients: z.array(recipientRefSchema),
}) satisfies z.ZodType<SendRecord>

/** What is fixed when a notification is accepted. Its marks change and are stored beside it. */
export const acceptedNotificationSchema = z.strictObject({
  identity: sendIdentitySchema,
  recipient: recipientRefSchema,
  sequence: z.number().int().positive(),
  level: z.enum(['weak', 'strong']),
  cause: causeSchema,
  acceptedAt: instantSchema,
  replaceKey: z.string().nullable(),
  quiet: z.boolean(),
}) satisfies z.ZodType<Omit<NotificationRecord, 'marks'>>

export { marksSchema }

export const subscriptionSchema = z.strictObject({
  recipient: recipientRefSchema,
  source: sourceNameSchema,
  type: eventTypeNameSchema,
  scope: scopeSchema,
  filter: filterSchema.exactOptional(),
  level: levelSchema,
  note: noteSchema.nullable(),
  term: termSchema,
  creator: creatorSchema,
  expired: z.boolean(),
}) satisfies z.ZodType<Subscription>

export const closedScopeSchema = z.strictObject({
  source: sourceNameSchema,
  scope: z.string().min(1),
  event: sendIdentitySchema,
  levels: z.strictObject({ person: z.enum(['weak', 'strong']), agent: z.enum(['weak', 'strong']) }),
  closedAt: instantSchema,
}) satisfies z.ZodType<ClosedScope>

export const beatSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('default') }),
  z.strictObject({ kind: z.literal('off') }),
  z.strictObject({ kind: z.literal('every'), minutes: z.number().int().positive() }),
]) satisfies z.ZodType<Beat>

export const strategyRecordSchema = z.strictObject({
  chosen: z.strictObject({ kind: z.string().min(1), params: z.unknown() }).nullable(),
  revision: z.number().int().positive(),
  since: instantSchema,
}) satisfies z.ZodType<StrategyRecord>

export const strategyFailureRowSchema = z.strictObject({
  recipient: recipientRefSchema,
  failure: z.strictObject({ kind: z.string(), reason: z.string(), at: instantSchema }),
})

export const pullStateSchema = z.strictObject({
  source: sourceNameSchema,
  cursor: z.string().nullable(),
  failures: z.number().int().nonnegative(),
  nextAt: instantSchema.nullable(),
  downSince: instantSchema.nullable(),
}) satisfies z.ZodType<PullState>

export const destinationSchema = z.strictObject({
  recipient: recipientRefSchema,
  id: z.string().min(1),
  channel: channelNameSchema,
  address: z.string(),
  minLevel: z.enum(['strong', 'weak']),
  enabled: z.boolean(),
  builtin: z.boolean(),
  lastStrongAt: instantSchema.nullable(),
  strongCursor: z.number().int().nonnegative(),
  strongUnits: z.number().int().nonnegative(),
  blockedSince: instantSchema.nullable(),
  standingTold: z.string().optional(),
}) satisfies z.ZodType<Destination>

const unitEntrySchema = z.strictObject({
  identity: sendIdentitySchema,
  source: sourceNameSchema,
  type: eventTypeNameSchema,
  title: z.string(),
  emitter: recipientRefSchema.nullable().default(null),
})

const standingItemSchema = z.strictObject({
  id: z.string().min(1),
  source: sourceNameSchema,
  type: eventTypeNameSchema,
  subject: z.string().nullable(),
  title: z.string(),
  locator: locatorSchema.nullable(),
  since: instantSchema,
  place: placeSchema.nullable().optional(),
})

const unitBodySchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('single'),
    entry: unitEntrySchema.extend({
      body: z.string(),
      locator: locatorSchema.nullable(),
      cause: causeSchema,
      external: z.boolean(),
    }),
  }),
  z.strictObject({
    kind: z.literal('digest'),
    count: z.number().int().nonnegative(),
    listed: z.array(unitEntrySchema),
    standingOpen: z.number().int().nonnegative().nullable(),
  }),
  z.strictObject({ kind: z.literal('standing'), item: standingItemSchema }),
])

const deliveryResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('delivered') }),
  z.strictObject({ kind: z.literal('failed'), reason: z.string(), retryable: z.boolean() }),
  z.strictObject({ kind: z.literal('unknown') }),
])

export const storedUnitSchema = z.strictObject({
  id: z.string().min(1),
  destination: z.strictObject({ recipient: recipientRefSchema, id: z.string().min(1) }),
  kind: z.enum(['strong', 'beat', 'standing']),
  members: z.array(sendIdentitySchema),
  body: unitBodySchema,
  formedAt: instantSchema,
  depth: z.number().int().positive().default(1),
  attempts: z.number().int().nonnegative(),
  state: z.enum(['pending', 'delivered', 'stopped']),
  dueAt: instantSchema,
  last: deliveryResultSchema.nullable(),
}) satisfies z.ZodType<StoredUnit>

/** The most rows one statement may return. More is a failure, never a shorter answer. */
export const ROW_LIMIT = 20_000

/** The scripts a commit may run. The participant refuses any other name. */
export const SCRIPTS = [
  'accept',
  'mark',
  'snooze',
  'subscribe',
  'setBeat',
  'setStrategy',
  'setFocus',
  'setCeiling',
  'noteStrategyFailure',
  'destination',
  'formStrong',
  'formBeat',
  'remind',
  'recordDelivery',
  'setPullState',
  'closeScope',
  'prune',
] as const
export type ScriptName = (typeof SCRIPTS)[number]
