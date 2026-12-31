import { longRunPolicySchema } from '@omne-harness/long-run-local'
import { z } from 'zod'

/** What a deployment sets of long runs where it lists this plugin. */
export const longRunConfigSchema = z.strictObject({ policy: longRunPolicySchema })
export type LongRunConfig = z.output<typeof longRunConfigSchema>
