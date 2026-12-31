import { guardianPolicySchema } from '@omne-harness/guardian-local'
import { z } from 'zod'

/** What a deployment sets of its reviews where it lists this plugin. */
export const guardianConfigSchema = z.strictObject({
  policy: guardianPolicySchema.prefault({}),
  decisions: z.strictObject({ pollMs: z.int().positive() }).prefault({ pollMs: 25 }),
})
export type GuardianConfig = z.output<typeof guardianConfigSchema>
