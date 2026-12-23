import { isDelayTable, isLookupSchedule } from './push-values.ts'

export type ResultPushLimits = Readonly<{
  maxConcurrentCalls: number
  maxRedeliveries: number
  maxCleanupSteps: number
  maxPendingAccountsPerTenant: number
  /** The times after a dispatch ended at which its cost is looked up; a miss at the last gives up. */
  costLookupAfterMs: readonly number[]
  /** The pauses before a call that still owes work is woken again; the last one repeats. */
  delaysMs: readonly number[]
}>

const LIMIT_NAMES = [
  'maxConcurrentCalls',
  'maxRedeliveries',
  'maxCleanupSteps',
  'maxPendingAccountsPerTenant',
] as const

export function checkedLimits(limits: ResultPushLimits): ResultPushLimits {
  for (const name of LIMIT_NAMES) {
    const value: unknown = limits?.[name]
    const lower = name === 'maxRedeliveries' ? 0 : 1
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < lower)
      throw new RangeError(`model result push: ${name} must be an integer of at least ${lower}`)
  }
  if (!isDelayTable(limits?.delaysMs))
    throw new RangeError('model result push: delaysMs must list integers of at least 1')
  if (!isLookupSchedule(limits?.costLookupAfterMs))
    throw new RangeError(
      'model result push: costLookupAfterMs must list integers of at least 0, never decreasing',
    )
  return {
    ...limits,
    delaysMs: [...limits.delaysMs],
    costLookupAfterMs: [...limits.costLookupAfterMs],
  }
}
