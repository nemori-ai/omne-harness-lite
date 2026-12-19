import { z } from 'zod'
import { ScheduleRefSchema as ref, ScheduleLabelSchema, ScheduleReasonSchema } from './values.ts'
import { ScheduleDefinitionSchema, type ScheduleDefinition } from './definition.ts'

export const ScheduleFeatureValueSchema = z.union([z.string(), z.number().finite(), z.boolean()])
export const ScheduleFeatureParametersSchema = z.record(ref, ScheduleFeatureValueSchema)
export const ScheduleFeatureParameterSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('string'), title: ScheduleLabelSchema, default: z.string() }),
  z.strictObject({
    kind: z.literal('number'),
    title: ScheduleLabelSchema,
    default: z.number().finite(),
  }),
  z.strictObject({ kind: z.literal('boolean'), title: ScheduleLabelSchema, default: z.boolean() }),
])
/** What a system feature tells about itself: the data of an item of the point `schedule.features`. */
export const ScheduleFeatureInfoSchema = z.strictObject({
  name: ref,
  version: z.int().positive(),
  title: ScheduleLabelSchema,
  description: ScheduleReasonSchema,
  controllable: z.boolean(),
  parameters: z.record(ref, ScheduleFeatureParameterSchema),
  staggerWindowMs: z.int().nonnegative(),
  policyVersion: ref,
})
/** The time rule and the purpose of the schedule a subscription makes; its label is the feature's title. */
export type ScheduleFeatureTemplate = Omit<ScheduleDefinition, 'label'>
export type ScheduleFeature = ScheduleFeatureInfo &
  Readonly<{
    template(
      parameters: ScheduleFeatureParameters,
    ): ScheduleFeatureTemplate | Promise<ScheduleFeatureTemplate>
  }>
/** What a schedule made by a subscription keeps of it; the offset is computed once, when it is made. */
export const ScheduleSubscriptionSchema = z.strictObject({
  feature: ref,
  featureVersion: z.int().positive(),
  parameters: ScheduleFeatureParametersSchema,
  staggerOffsetMs: z.int().nonnegative(),
  policyVersion: ref,
})
/** What subscribing or changing parameters will write: the definition and the subscription; the offset is null until the schedule has its identity. */
export const ScheduleSubscriptionPlanSchema = z.strictObject({
  definition: ScheduleDefinitionSchema,
  subscription: ScheduleSubscriptionSchema.extend({
    staggerOffsetMs: z.int().nonnegative().nullable(),
  }),
  staggerWindowMs: z.int().nonnegative(),
})
export const ScheduleFeatureCatalogSchema = z.strictObject({
  features: z.array(ScheduleFeatureInfoSchema),
})
export type ScheduleFeatureValue = z.infer<typeof ScheduleFeatureValueSchema>
export type ScheduleFeatureParameters = z.infer<typeof ScheduleFeatureParametersSchema>
export type ScheduleFeatureParameter = z.infer<typeof ScheduleFeatureParameterSchema>
export type ScheduleFeatureInfo = z.infer<typeof ScheduleFeatureInfoSchema>
export type ScheduleSubscription = z.infer<typeof ScheduleSubscriptionSchema>
export type ScheduleFeatureCatalog = z.infer<typeof ScheduleFeatureCatalogSchema>
export type ScheduleSubscriptionPlan = z.infer<typeof ScheduleSubscriptionPlanSchema>
