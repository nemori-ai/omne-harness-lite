import { z } from 'zod'
import {
  actorSchema,
  drbIdSchema,
  definitionSchema,
  drbSchema,
  instantSchema,
  memberIdSchema,
  type Drb,
  type Json,
  type OutboxItem,
  type PendingSettle,
  type RecordEntry,
} from '@omne-harness/drb-contract'
import type { RequestRecord } from '@omne-harness/drb'

export const PARTICIPANT = 'drb.persistence'
export const PROTOCOL = 'drb-persistence/1'
export const HANDLER = 'drb.repository'
export const MIGRATION = { owner: PARTICIPANT, id: 'drb-1' }
export const TABLES = [
  'drb_drbs',
  'drb_records',
  'drb_requests',
  'drb_outbox',
  'drb_pending',
  'drb_graph',
]

/** A DRB as stored. A deleted one keeps its identity with an empty definition, so its title may be empty. */
export const storedDrbSchema = drbSchema
  .unwrap()
  .extend({
    definition: definitionSchema
      .unwrap()
      .extend({ title: z.string().max(120) })
      .readonly(),
  })
  .readonly() as unknown as z.ZodType<Drb>

const seq = z.number().int().positive()
const text = z.string()
const revisioned = z.strictObject({
  kind: z.enum(['created', 'adjusted', 'derived', 'slept', 'woke', 'released', 'deleted']),
  revision: z.number().int().min(1),
})
const recordWhatSchema = z.union([
  revisioned,
  z.strictObject({
    kind: z.literal('operation'),
    member: z.array(memberIdSchema),
    operation: text,
    request: text.nullable(),
    intent: text,
  }),
  z.strictObject({ kind: z.literal('call'), of: seq, call: text }),
  z.strictObject({ kind: z.literal('no-call'), of: seq, reason: text }),
  z.strictObject({ kind: z.literal('handoff'), to: text, input: text }),
  z.strictObject({ kind: z.enum(['used', 'left']), consumer: text }),
  z.strictObject({ kind: z.literal('unsettled-at-release'), call: text }),
])

export const recordEntrySchema = z.strictObject({
  drb: drbIdSchema,
  seq,
  at: instantSchema,
  by: actorSchema,
  what: recordWhatSchema,
}) as unknown as z.ZodType<RecordEntry>

const how = z.enum(['released', 'deleted'])
export const outboxItemSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    id: text,
    kind: z.literal('source-closed'),
    drb: drbIdSchema,
    how,
    at: instantSchema,
  }),
  z.strictObject({
    id: text,
    kind: z.literal('member-life'),
    holder: drbIdSchema,
    member: drbIdSchema,
    how,
    at: instantSchema,
  }),
]) as unknown as z.ZodType<OutboxItem>

export const pendingSettleSchema = z.strictObject({
  drb: drbIdSchema,
  member: memberIdSchema,
  event: z.enum(['sleep', 'wake', 'release', 'delete']),
  since: instantSchema,
  reason: text,
}) as unknown as z.ZodType<PendingSettle>

const jsonSchema = z.json() as unknown as z.ZodType<Json>
export const requestRecordSchema = z.strictObject({
  intent: text,
  result: jsonSchema,
}) as unknown as z.ZodType<RequestRecord>

/** The most rows one statement may return. More is a failure, never a shorter answer. */
export const ROW_LIMIT = 20_000

/** The scripts a commit may run. The participant refuses any other name. */
export const SCRIPTS = [
  'create',
  'adjust',
  'sleep',
  'operation',
  'note',
  'close',
  'pending',
  'dropOutbox',
] as const
export type ScriptName = (typeof SCRIPTS)[number]
