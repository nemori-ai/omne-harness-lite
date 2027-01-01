import { z } from 'zod'
import { SettingDefinitionsSchema, SettingsTargetSchema } from '@omne-harness/settings'
import { domainSchema, failureSchema } from './schema.ts'
import { SettingsTargetProjectionSchema } from './projection.ts'

export const STANDALONE_READ = {
  handler: 'settings.target-read',
  protocol: 'settings-target-read/1',
}
export const standaloneReadRequestSchema = z.strictObject({
  domain: domainSchema,
  target: SettingsTargetSchema,
})

export const STANDALONE_LIST = {
  handler: 'settings.target-list',
  protocol: 'settings-target-list/1',
}
export const STANDALONE_PAGE = 100
export const standaloneListRequestSchema = z.strictObject({
  domain: domainSchema,
  scopeRef: z.string(),
  after: z.string().nullable(),
})
export const StandaloneOpenTargetsSchema = z.union([
  z.strictObject({
    kind: z.literal('targets'),
    targets: z
      .array(z.strictObject({ target: SettingsTargetSchema, ownerRevision: z.number().int() }))
      .max(STANDALONE_PAGE),
    next: z.string().nullable(),
  }),
  failureSchema,
])
export type StandaloneOpenTargets = z.infer<typeof StandaloneOpenTargetsSchema>
export const StandaloneTargetReadResultSchema = z.union([
  z.strictObject({
    kind: z.literal('found'),
    projection: SettingsTargetProjectionSchema,
    retired: z.boolean(),
    withdrawn: z.boolean(),
    before: SettingDefinitionsSchema.optional(),
  }),
  z.strictObject({ kind: z.literal('not_found') }),
  failureSchema,
])
export type StandaloneTargetReadResult = z.infer<typeof StandaloneTargetReadResultSchema>
