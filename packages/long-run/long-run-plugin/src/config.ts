import { longRunPolicySchema } from '@omne-harness/long-run-local'
import { z } from 'zod'

/** What a deployment sets of long runs where it lists this plugin. */
export const longRunConfigSchema = z.strictObject({
  policy: longRunPolicySchema,
  /** What an agent writes down as asked is held against what the person said. The line goes with the model: both come from the measurements of #2961. */
  holding: z
    .strictObject({
      model: z.string().default('typesafe/jev-1.16'),
      line: z.number().positive().max(1).default(0.17),
      deadlineMs: z.number().int().positive().default(6000),
      pollMs: z.number().int().positive().default(50),
    })
    .prefault({}),
})
export type LongRunConfig = z.output<typeof longRunConfigSchema>
