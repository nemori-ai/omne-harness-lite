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
})
export type StandaloneMutation = z.infer<typeof StandaloneMutationSchema>

export const STANDALONE_PROJECTION = 'settings.target-projection'
