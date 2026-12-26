import { z } from 'zod'

const count = (minimum: number) => z.number().int().safe().min(minimum)
const text = z.string().min(1)

export const modelHostConfig = z.strictObject({
  host: z.strictObject({
    concurrencyLimit: count(1),
    scanBatchSize: count(1),
    delaysMs: z.array(count(1)).min(1),
  }),
  runtime: z.strictObject({
    outputBatchBytes: count(1),
    outputBatchDelayMs: count(0),
    observerBufferBytes: count(1),
    observerCheckIntervalMs: count(1),
    readIdleMs: count(1),
    resultPageTargetBytes: count(1),
    /** How a chain is kept warm. Absent: this deployment keeps none. */
    keepAlive: z.strictObject({ marginMs: count(1), spareMs: count(0), most: count(0) }).optional(),
  }),
  retry: z.strictObject({
    adoption: z.strictObject({ owner: text, name: text, revision: text, digest: text }),
    policy: z.strictObject({
      maxAttempts: count(1),
      maxElapsedMs: count(0),
      delaysMs: z.array(count(0)).min(1),
      jitter: z.number().min(0).max(1),
    }),
    replayResend: z.strictObject({ max: count(0) }),
    /** How often a request its upstream refused for its size goes again, each time within two thirds of what was refused. */
    sizeResend: z.strictObject({ max: count(0) }),
  }),
  results: z.strictObject({
    maxConcurrentCalls: count(1),
    maxRedeliveries: count(0),
    maxCleanupSteps: count(1),
    maxPendingAccountsPerTenant: count(1),
    costLookupAfterMs: z
      .array(count(0))
      .min(1)
      .refine(times => times.every((ms, at) => at === 0 || ms >= (times[at - 1] ?? 0)), {
        message: 'must never decrease',
      }),
    delaysMs: z.array(count(1)).min(1),
  }),
  live: z.strictObject({
    capacity: count(1),
    deadlines: z.strictObject({
      openMs: count(0),
      closeMs: count(0),
      drainMs: count(0),
      redeliverMs: count(0),
    }),
  }),
})

export type ModelHostConfig = z.output<typeof modelHostConfig>
