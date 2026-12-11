import type { CalendarSupplyApplication } from '@omne-harness/calendar'
import {
  calendarImportSeedInputSchema,
  calendarRefreshInputSchema,
  type CalendarCallContext,
} from '@omne-harness/calendar-contract'
import { z } from 'zod'
import type { CalendarRunnerEvent } from './events.ts'

export const timerDelaySchema = z.number().int().min(1).max(2_147_483_647)
const operationKeySchema = calendarRefreshInputSchema.unwrap().shape.operationKey

export const calendarRunnerConfigurationSchema = z.strictObject({
  contextSupplier: z.custom<() => Promise<CalendarCallContext>>(
    value => typeof value === 'function',
  ),
  /** Whether this process is the one that runs the supply now; a cycle of another process does nothing. Absent: it is. */
  owns: z.custom<() => Promise<boolean>>(value => typeof value === 'function').optional(),
  seed: calendarImportSeedInputSchema.nullable(),
  initializationOperationKey: operationKeySchema,
  acknowledgementKey: operationKeySchema,
  /** The wait before a cycle that did not finish its work, or found the supply held elsewhere, is done again. */
  retryMs: timerDelaySchema,
  /** The waits of the time the assembly runs on: after a delay, and at an instant of its wall clock; each returns its cancel. */
  timers: z.custom<
    Readonly<{
      after(delayMs: number, fire: () => void): () => void
      at(epochMs: number, fire: () => void): () => void
    }>
  >(
    value =>
      typeof value === 'object' &&
      value !== null &&
      typeof (value as { after?: unknown }).after === 'function' &&
      typeof (value as { at?: unknown }).at === 'function',
  ),
  drainTimeoutMs: timerDelaySchema,
  limit: z.number().int().min(1).max(100),
  phases: z.strictObject({
    recover: z.boolean(),
    runDue: z.boolean(),
    deliverReactions: z.boolean(),
  }),
  observer: z.strictObject({
    name: z.string().trim().min(1),
    observe: z.custom<(event: CalendarRunnerEvent) => void | Promise<void>>(
      value => typeof value === 'function',
    ),
  }),
})

export type CalendarRunnerConfiguration = z.infer<typeof calendarRunnerConfigurationSchema>
export type CalendarSupplyRunnerOptions = CalendarRunnerConfiguration &
  Readonly<{ supply: CalendarSupplyApplication }>
