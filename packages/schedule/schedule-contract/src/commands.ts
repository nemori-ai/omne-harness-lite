import { z } from 'zod'
import {
  ScheduleOperationKeySchema,
  ScheduleRevisionSchema,
  ScheduleIdSchema,
  ScheduleLabelSchema,
  ScheduleInstructionSchema,
  ScheduleReasonSchema,
  ScheduleRefSchema,
} from './values.ts'
import { ScheduleDefinitionSchema, ScheduleInitialStateSchema } from './definition.ts'
import { ScheduleReminderContentSchema } from './work.ts'
import { ScheduleFeatureParametersSchema } from './features.ts'
export const ScheduleCommandMetaSchema = z.strictObject({
  operationKey: ScheduleOperationKeySchema,
  expectedRevision: ScheduleRevisionSchema.nullable(),
})
export type ScheduleCommandMeta = z.infer<typeof ScheduleCommandMetaSchema>
export const ScheduleCreateRequestSchema = z.strictObject({
  definition: ScheduleDefinitionSchema,
  initial: ScheduleInitialStateSchema,
  meta: ScheduleCommandMetaSchema.extend({ expectedRevision: z.null() }),
})
export type ScheduleCreateRequest = z.infer<typeof ScheduleCreateRequestSchema>
export const SchedulePatchSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('label'), label: ScheduleLabelSchema }),
  z.strictObject({
    kind: z.literal('executionText'),
    instruction: ScheduleInstructionSchema,
    label: ScheduleLabelSchema.nullable(),
    /** The marks that go with the work from here on; the schedule sets them, whatever its caller wrote. */
    carried: z.array(z.string().min(1)).optional(),
  }),
  z.strictObject({
    kind: z.literal('reminderContent'),
    content: ScheduleReminderContentSchema,
    label: ScheduleLabelSchema.nullable(),
  }),
])
const common = {
  scheduleId: ScheduleIdSchema,
  meta: ScheduleCommandMetaSchema.extend({ expectedRevision: ScheduleRevisionSchema }),
}
export const ScheduleCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ ...common, action: z.literal('update'), patch: SchedulePatchSchema }),
  z.strictObject({
    ...common,
    action: z.literal('reviseDraft'),
    definition: ScheduleDefinitionSchema,
    reason: ScheduleReasonSchema,
  }),
  z.strictObject({
    ...common,
    action: z.enum([
      'pause',
      'resume',
      'stop',
      'promote',
      'discard',
      'confirmArchive',
      'withdrawArchiveConfirmation',
    ]),
    reason: ScheduleReasonSchema.nullable(),
  }),
  z.strictObject({
    ...common,
    action: z.literal('replace'),
    successor: ScheduleDefinitionSchema,
    reason: ScheduleReasonSchema,
  }),
])
export type ScheduleCommand = z.infer<typeof ScheduleCommandSchema>
export type SchedulePatch = z.infer<typeof SchedulePatchSchema>
/** Subscribes the caller's owner to a controllable system feature; parameters left out take their defaults. */
export const ScheduleSubscribeRequestSchema = z.strictObject({
  feature: ScheduleRefSchema,
  parameters: ScheduleFeatureParametersSchema,
  meta: ScheduleCommandMetaSchema.extend({ expectedRevision: z.null() }),
})
/** Changes the parameters of the schedule a subscription made: one definition revision. Stop it with `stop`. */
export const ScheduleChangeSubscriptionRequestSchema = z.strictObject({
  ...common,
  parameters: ScheduleFeatureParametersSchema,
})
export type ScheduleSubscribeRequest = z.infer<typeof ScheduleSubscribeRequestSchema>
export type ScheduleChangeSubscriptionRequest = z.infer<
  typeof ScheduleChangeSubscriptionRequestSchema
>
