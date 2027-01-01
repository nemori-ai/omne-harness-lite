import { imPolicySchema } from '@omne-harness/im-local'
import { SLACK } from '@omne-harness/im-slack'
import { z } from 'zod'

/** What a deployment sets of the IM where it lists this plugin. */
export const imConfigSchema = z.strictObject({
  policy: imPolicySchema.prefault({}),
  slack: z
    .strictObject({
      apiUrl: z.url().default(SLACK.apiUrl),
      timeoutMs: z.number().int().min(1).default(SLACK.timeoutMs),
    })
    .prefault({}),
})
export type ImConfig = z.output<typeof imConfigSchema>
