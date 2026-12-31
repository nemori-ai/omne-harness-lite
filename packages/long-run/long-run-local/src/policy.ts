import { z } from 'zod'

/** Every value the provider runs on. An invalid value refuses to load. */
export const longRunPolicySchema = z.strictObject({
  /** How often every tenant is looked at for books that owe something. */
  reconcileIntervalMs: z.number().int().min(1000),
  limits: z
    .strictObject({
      /** How often in a row the agent is sent on while no less is left. */
      sendsOn: z.number().int().positive().default(3),
    })
    .prefault({}),
})
export type LongRunPolicy = z.infer<typeof longRunPolicySchema>
