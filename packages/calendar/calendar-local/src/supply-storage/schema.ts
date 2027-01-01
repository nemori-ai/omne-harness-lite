import { z } from 'zod'
import {
  calendarIdSchema,
  calendarProbeObservationSchema,
  calendarSourceStandingSchema,
  calendarSeedMaterialSchema,
  contentHashSchema,
  instantSchema,
} from '@omne-harness/calendar-contract'
import {
  ackSchema,
  commandSchema,
  operationQuerySchema,
  settledCommandSchema,
} from '../storage/schema.ts'

export const PARTICIPANT = 'calendar.supply'
export const PROTOCOL = 'calendar-supply-storage/1'
export const HANDLER = 'calendar.supply-read'
export const DOMAIN = 'system.calendar'
export const AUTHORITY_FACT = {
  key: 'calendar.supply-authority',
  protocol: 'calendar-supply-authority/1',
} as const
export const RESULT_FACT = { key: 'calendar.supply-result', protocol: PROTOCOL } as const
export const MIGRATION = { owner: PARTICIPANT, id: 'calendar-supply-1' } as const
export const TABLES = [
  'ca_supply_runs',
  'ca_supply_probes',
  'ca_supply_sources',
  'ca_supply_acks',
  'ca_supply_materials',
] as const
export const PAGE_LIMIT = 100
export const MAX_MATERIAL_BYTES = 67_108_864
export const MAX_RECORD_BYTES = 4 * 1024 * 1024
export const READ_BYTES = 128 * 1024 * 1024
export const text = z
  .string()
  .min(1)
  .refine(value => value.isWellFormed())
export const key = text.refine(value => Buffer.byteLength(value) <= 128)
export const scopeSchema = z.strictObject({ systemScopeRef: text, calendarId: calendarIdSchema })
export const runSchema = z.strictObject({ command: commandSchema, preparedAt: instantSchema })
export const settledRunSchema = z.strictObject({
  command: settledCommandSchema,
  preparedAt: instantSchema,
})
export const storedRunSchema = z.union([runSchema, settledRunSchema])
export const journalRunSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('pending'), run: runSchema }),
  z.strictObject({ state: z.literal('completed'), run: settledRunSchema }),
])
export const completionSchema = z.discriminatedUnion('kind', [
  operationQuerySchema.extend({
    kind: z.literal('recorded'),
    operationRef: text,
    completedAt: instantSchema,
    disposition: z.enum(['published', 'noChange', 'withheld', 'rejected']),
  }),
  operationQuerySchema.extend({
    kind: z.literal('refused'),
    completedAt: instantSchema,
    reason: z.enum([
      'invalid',
      'operationKeyConflict',
      'generationConflict',
      'versionConflict',
      'contentHashConflict',
      'staleSeed',
      'authorityRejected',
    ]),
  }),
])
export const probeQuerySchema = scopeSchema.extend({
  operationKey: key,
  fingerprint: contentHashSchema,
})
export const probeSchema = probeQuerySchema.extend({
  policyVersion: text,
  observation: calendarProbeObservationSchema,
  nextDue: instantSchema,
})
export const acknowledgementQuerySchema = z.strictObject({ id: text, acknowledgementKey: key })
export const storedSchema = z.strictObject({
  reference: text,
  material: calendarSeedMaterialSchema,
})
/** A standing as stored. One written before the first failure was kept counts from the observation it holds. */
export const storedStandingSchema = calendarSourceStandingSchema
  .unwrap()
  .partial({ failingSince: true })
  .transform(({ failingSince, ...standing }) => ({
    ...standing,
    failingSince:
      failingSince ?? (standing.consecutiveFailures > 0 ? standing.observation.observedAt : null),
  }))
export const healthSchema = z.strictObject({
  sources: z.array(calendarSourceStandingSchema),
  consecutiveFailures: z.int().nonnegative(),
  failingSince: instantSchema.nullable(),
  lastFailed: z.strictObject({ came: z.array(text), reasons: z.array(z.string()) }).optional(),
  lastSuccess: instantSchema.nullable(),
  pendingRuns: z.array(runSchema),
})
export const outstandingSchema = z.strictObject({
  pendingRuns: z.boolean(),
  nextDue: instantSchema.nullable(),
})
export const writeSchema = z
  .discriminatedUnion('action', [
    z.strictObject({ action: z.literal('run.prepare'), systemScopeRef: text, payload: runSchema }),
    z.strictObject({
      action: z.literal('run.complete'),
      systemScopeRef: text,
      payload: completionSchema,
    }),
    z.strictObject({
      action: z.literal('probe.record'),
      systemScopeRef: text,
      payload: probeSchema,
    }),
    z.strictObject({ action: z.literal('ack.prepare'), systemScopeRef: text, payload: ackSchema }),
    z.strictObject({
      action: z.literal('material.preserve'),
      systemScopeRef: text,
      payload: storedSchema,
    }),
  ])
  .superRefine((input, ctx) => {
    const nested =
      input.action === 'run.prepare'
        ? input.payload.command.address.systemScopeRef
        : input.action === 'run.complete'
          ? input.payload.address.systemScopeRef
          : input.action === 'probe.record'
            ? input.payload.systemScopeRef
            : input.systemScopeRef
    if (nested !== input.systemScopeRef) ctx.addIssue({ code: 'custom', message: 'scopeMismatch' })
  })
export type Write = z.infer<typeof writeSchema>
export const readSchema = z.discriminatedUnion('kind', [
  scopeSchema.extend({ kind: z.literal('health') }),
  z.strictObject({ kind: z.literal('material'), systemScopeRef: text, reference: text }),
  z.strictObject({ kind: z.literal('run'), systemScopeRef: text, operationRef: text }),
  z.strictObject({
    kind: z.literal('pending'),
    systemScopeRef: text,
    limit: z.int().min(1).max(PAGE_LIMIT),
  }),
  z.strictObject({ kind: z.literal('outstanding'), systemScopeRef: text }),
  z.strictObject({
    kind: z.literal('due'),
    systemScopeRef: text,
    at: instantSchema,
    limit: z.int().min(1).max(PAGE_LIMIT),
  }),
])
export type Read = z.infer<typeof readSchema>
