import { z } from 'zod'
import {
  actorSchema,
  drbIdSchema,
  instantSchema,
  memberIdSchema,
  resourceRefSchema,
  type Json,
  type OutboxItem,
  type PendingSettle,
  type RecordEntry,
} from '@omne-harness/drb-contract'
import type { AdoptedSelection, RequestRecord } from '@omne-harness/drb'

export const PARTICIPANT = 'drb.persistence'
export const PROTOCOL = 'drb-persistence/1'
export const HANDLER = 'drb.repository'
export const MIGRATION = { owner: PARTICIPANT, id: 'drb-1' }
export const CONSUMERS_MIGRATION = { owner: PARTICIPANT, id: 'drb-2' }
export const TABLES = [
  'drb_drbs',
  'drb_records',
  'drb_requests',
  'drb_outbox',
  'drb_pending',
  'drb_graph',
  'drb_adoptions',
]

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
  z.strictObject({
    kind: z.literal('note'),
    member: z.array(memberIdSchema).nullable(),
    words: text,
    request: text.nullable(),
  }),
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
    outers: z.array(drbIdSchema).optional(),
  }),
  z.strictObject({
    id: text,
    kind: z.literal('operation'),
    drb: drbIdSchema,
    seq,
    by: actorSchema,
    member: z.array(memberIdSchema),
    operation: text,
    call: text.nullable(),
    at: instantSchema,
    outers: z.array(drbIdSchema).optional(),
  }),
  z.strictObject({
    id: text,
    kind: z.literal('note'),
    drb: drbIdSchema,
    seq,
    by: actorSchema,
    member: z.array(memberIdSchema).nullable(),
    words: text,
    at: instantSchema,
    outers: z.array(drbIdSchema).optional(),
  }),
]) as unknown as z.ZodType<OutboxItem>

export const pendingSettleSchema = z.strictObject({
  drb: drbIdSchema,
  member: memberIdSchema,
  event: z.enum(['sleep', 'wake', 'release', 'delete']),
  since: instantSchema,
  reason: text,
  ref: resourceRefSchema.optional(),
  role: text.optional(),
}) as unknown as z.ZodType<PendingSettle>

const jsonSchema = z.json() as unknown as z.ZodType<Json>
export const requestRecordSchema = z.strictObject({
  intent: text,
  result: jsonSchema,
}) as unknown as z.ZodType<RequestRecord>

const from = z.array(memberIdSchema)
export const adoptedSelectionSchema = z.strictObject({
  drb: drbIdSchema,
  revision: z.number().int().min(0),
  roots: z.array(z.strictObject({ directory: text, scope: jsonSchema, from })),
  layer: z.array(z.strictObject({ key: text, source: jsonSchema, from })),
}) as unknown as z.ZodType<AdoptedSelection>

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
  'adopt',
] as const
export type ScriptName = (typeof SCRIPTS)[number]
