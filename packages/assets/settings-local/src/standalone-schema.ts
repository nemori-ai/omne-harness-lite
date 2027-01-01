import { z } from 'zod'
import {
  SettingDefinitionsSchema,
  SettingsIdSchema,
  SettingsTargetSchema,
  SettingsSourceIdentitiesSchema,
} from '@omne-harness/settings'
import { SettingsTargetProjectionSchema } from './projection.ts'
import { StandalonePublicationRefSchema } from './standalone-publication.ts'
export const STANDALONE_PARTICIPANT = 'settings.targets'
export const STANDALONE_PROTOCOL = 'settings-targets/1'
export const STANDALONE_TABLES = ['st_targets', 'st_definitions']
export const STANDALONE_MIGRATION = { owner: STANDALONE_PARTICIPANT, id: 'settings-targets-1' }
export const StandaloneTargetSchema = z.strictObject({
  target: SettingsTargetSchema,
  publicationRef: StandalonePublicationRefSchema.nullable(),
  definition: SettingDefinitionsSchema,
  sources: SettingsSourceIdentitiesSchema,
  grants: SettingsTargetProjectionSchema.shape.grants,
})
export const StandaloneMutationSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('provision'),
    operationId: SettingsIdSchema,
    record: StandaloneTargetSchema,
    expectedRevision: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER - 1)
      .nullable(),
  }),
  ...(['retire', 'withdraw', 'restore'] as const).map(kind =>
    z.strictObject({
      kind: z.literal(kind),
      operationId: SettingsIdSchema,
      target: SettingsTargetSchema,
      expectedRevision: z
        .number()
        .int()
        .nonnegative()
        .max(Number.MAX_SAFE_INTEGER - 1),
    }),
  ),
])
export const StandaloneRecordSchema = z.strictObject({
  projection: SettingsTargetProjectionSchema.omit({ sources: true, enabled: true }).extend({
    sourceLayout: SettingsSourceIdentitiesSchema,
    publicationRef: StandalonePublicationRefSchema.nullable(),
  }),
  retired: z.boolean(),
  /** Withdrawn by its owner: out like a retired one, and the owner can restore it. */
  withdrawn: z.literal(true).optional(),
  /** The definition before the one in force: what was set under it is compared with it. */
  before: SettingDefinitionsSchema.optional(),
})
export const StandaloneProvisionItemSchema = z.strictObject({
  record: StandaloneTargetSchema,
  allowUpdate: z.boolean().optional(),
  /** Whoever declares it makes the version out of what its settings mean, so the same version may be worded otherwise. What a gate covers is no part of that: it is in the body of the asset. */
  versionOfMeaning: z.literal(true).optional(),
})
export const StandaloneProvisionManySchema = z
  .strictObject({
    kind: z.literal('provisionMany'),
    operationId: SettingsIdSchema,
    items: z.array(StandaloneProvisionItemSchema).min(1).max(128),
  })
  .refine(
    command =>
      new Set(command.items.map(item => JSON.stringify(item.record.target))).size ===
      command.items.length,
  )
export const StandaloneProvisionOutcomeSchema = z.strictObject({
  target: SettingsTargetSchema,
  status: z.enum(['ready', 'inactive']),
  revision: z.number().int().nonnegative(),
})
export type StandaloneMutation = z.infer<typeof StandaloneMutationSchema>
export type StandaloneTargetRecord = z.infer<typeof StandaloneTargetSchema>
export type StandaloneProvisionItem = z.infer<typeof StandaloneProvisionItemSchema>
export type StandaloneProvisionManyCommand = z.infer<typeof StandaloneProvisionManySchema>
export type StandaloneProvisionItemOutcome = z.infer<typeof StandaloneProvisionOutcomeSchema>

export const STANDALONE_PROJECTION = 'settings.target-projection'
