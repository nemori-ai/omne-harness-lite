import { longRunPolicySchema } from '@omne-harness/long-run-local'
import { z } from 'zod'

/** What a deployment sets of long runs where it lists this plugin. */
export const longRunConfigSchema = z.strictObject({
  policy: longRunPolicySchema,
  /** The line was measured with this model: another one needs its own. */
  holding: z
    .strictObject({
      model: z.string().default('typesafe/jev-1.16'),
      line: z.number().positive().max(1).default(0.17),
      deadlineMs: z.number().int().positive().default(6000),
      pollMs: z.number().int().positive().default(50),
      releaseMs: z.number().int().positive().default(60_000),
    })
    .prefault({}),
})
export type LongRunConfig = z.output<typeof longRunConfigSchema>
