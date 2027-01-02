import { z } from 'zod'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const ms = (least = 1) => z.number().int().min(least)

/** Every value the provider runs on. An invalid value refuses to load. */
export const imPolicySchema = z.strictObject({
  limits: z
    .strictObject({
      gatherMs: ms().default(1_500),
      gather: ms().default(20),
      quietMs: ms().default(7 * DAY),
      lateMs: ms().default(2 * 60 * MINUTE),
      hourly: ms().default(20),
      looks: ms().default(5),
      lookMs: ms().default(2_000),
      waitMs: ms(0).default(MINUTE),
      givenUpMs: ms().default(MINUTE),
      keptMs: ms().default(14 * DAY),
      jobMs: ms().default(15_000),
      beginsWithinMs: ms().default(10 * MINUTE),
    })
    .prefault({}),
  link: z
    .strictObject({
      /** How long before an account that could not be linked is tried again, twice as long each time. */
      againMs: ms().default(5_000),
      againAtMostMs: ms().default(10 * MINUTE),
      /** How often a platform that is asked for what came is asked. */
      pullMs: ms().default(10_000),
      /** How long nothing can be heard before the person is told. */
      awayMs: ms().default(10 * MINUTE),
    })
    .prefault({}),
})
export type ImPolicy = z.infer<typeof imPolicySchema>
