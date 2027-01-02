import { z } from 'zod'
import {
  SettingDefinitionsSchema,
  SettingsDefinitionRefSchema,
  SettingsIdSchema,
  SettingsReferenceSchema,
  SettingsTargetSchema,
  SettingsSourceLayoutSchema,
  type SettingsPageKey,
  type SettingsTarget,
} from '@omne-harness/settings'
import { domainSchema } from './schema.ts'

/** The most targets one page captures. */
export const MAX_SETTINGS_PAGE = 100
/** What the targets of one page may take before the page ends early. */
export const SETTINGS_PAGE_BYTES = 384 * 1024

export const settingsStandaloneProjectionFact = {
  key: 'settings.standalone-projection',
  protocol: 'settings-projection/1',
}
export const settingsAssetsProjectionFact = {
  key: 'settings.assets-projection',
  protocol: 'settings-projection/1',
}
export const SettingsPageKeySchema = z.tuple(
  [SettingsIdSchema, SettingsIdSchema],
  SettingsReferenceSchema,
)
/** Where an independent target stands among its kind: two holdings may each bring one of the same name. */
export const independentPageKey = (
  target: Extract<SettingsTarget, { kind: 'independent' }>,
): SettingsPageKey => [
  target.providerId,
  target.definitionId,
  ...(target.holdingRef === undefined ? [] : [target.holdingRef]),
]
export const SettingsPageSchema = z.strictObject({
  next: SettingsPageKeySchema.nullable(),
  extent: z.string().max(256),
})
export const SettingsProjectionBindingSchema = z.strictObject({
  domain: domainSchema,
  principalRef: SettingsReferenceSchema,
  captureId: SettingsIdSchema,
  request: z
    .strictObject({
      deploymentRef: SettingsIdSchema,
      mode: z.enum(['management', 'runtime']),
      targets: z.array(SettingsTargetSchema).max(128),
      selectionRef: SettingsIdSchema.nullable(),
      page: z
        .strictObject({
          kind: z.enum(['asset', 'independent']),
          categories: z.array(SettingsIdSchema).min(1).max(64).exactOptional(),
          after: SettingsPageKeySchema.nullable(),
          limit: z.number().int().min(1).max(MAX_SETTINGS_PAGE),
        })
        .exactOptional(),
    })
    .refine(
      ({ page, targets, mode }) =>
        page === undefined || (targets.length === 0 && mode === 'management'),
      'a page is of a management view that names no target',
    ),
})
export const SettingsTargetProjectionSchema = z.strictObject({
  target: SettingsTargetSchema,
  /** The asset the holding of an asset target names; a projection recorded before the name was captured has none. */
  asset: z.strictObject({ category: SettingsIdSchema, name: SettingsIdSchema }).exactOptional(),
  enabled: z.boolean(),
  definitionRef: SettingsDefinitionRefSchema,
  definition: SettingDefinitionsSchema,
  sources: SettingsSourceLayoutSchema,
  grants: z
    .array(
      z.strictObject({
        sourceId: SettingsIdSchema,
        actions: z.array(z.enum(['set', 'clear', 'lock', 'unlock'])).max(4),
      }),
    )
    .max(32),
  ownerRevision: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER - 1),
})
export const SettingsOwnerProjectionSchema = z.strictObject({
  binding: SettingsProjectionBindingSchema,
  views: z.array(SettingsTargetProjectionSchema).max(128),
  page: SettingsPageSchema.exactOptional(),
})
export type SettingsProjectionBinding = z.infer<typeof SettingsProjectionBindingSchema>
export type SettingsTargetProjection = z.infer<typeof SettingsTargetProjectionSchema>
export type SettingsOwnerProjection = z.infer<typeof SettingsOwnerProjectionSchema>
