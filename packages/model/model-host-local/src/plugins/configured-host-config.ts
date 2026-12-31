import type {
  LiveDeadlines,
  ModelConfiguration,
  ReplayResend,
  SizeResend,
} from '@omne-harness/model'
import type { Adoption } from '@omne-harness/model-contract'
import { parseRetryPolicy, type RetryPolicy } from '@omne-harness/retry'
import { fieldOf, isRecord } from '../fields.ts'
import { modelHostConfigSchema, type ModelHostSettings } from './config.ts'
import { isDelayTable, isLookupSchedule } from './push-values.ts'
import type { ResultPushLimits } from './push-limits.ts'

export type ConfiguredModelHostSettings = Readonly<{
  host: ModelHostSettings
  runtime: ModelConfiguration
  results: ResultPushLimits
  retry: Readonly<{
    adoption: Adoption
    policy: RetryPolicy
    replayResend: ReplayResend
    sizeResend: SizeResend
  }>
  /** How many events a live call holds, and its deadlines. */
  live: Readonly<{ capacity: number; deadlines: LiveDeadlines }>
}>

type Parsed<T> = Readonly<{ value: T }> | Readonly<{ issues: { message: string }[] }>
type Bound = Readonly<{ minimum: number; safe: boolean; optional?: true }>

const RUNTIME_BOUNDS = {
  outputBatchBytes: { minimum: 1, safe: false },
  outputBatchDelayMs: { minimum: 0, safe: false },
  observerBufferBytes: { minimum: 1, safe: false },
  observerCheckIntervalMs: { minimum: 1, safe: true },
  jobFollowIntervalMs: { minimum: 1, safe: true, optional: true },
  batchFollowIntervalMs: { minimum: 1, safe: true, optional: true },
  readIdleMs: { minimum: 1, safe: false },
  resultPageTargetBytes: { minimum: 1, safe: false },
} satisfies Record<Exclude<keyof ModelConfiguration, 'keepAlive' | 'unkeptDelaysMs'>, Bound>
const KEEP_ALIVE_BOUNDS = {
  marginMs: { minimum: 1, safe: true },
  spareMs: { minimum: 0, safe: true },
  most: { minimum: 0, safe: true },
} satisfies Record<keyof NonNullable<ModelConfiguration['keepAlive']>, Bound>
const RESULT_BOUNDS = {
  maxConcurrentCalls: { minimum: 1, safe: true },
  maxRedeliveries: { minimum: 0, safe: true },
  maxCleanupSteps: { minimum: 1, safe: true },
  maxPendingAccountsPerTenant: { minimum: 1, safe: true },
} satisfies Record<Exclude<keyof ResultPushLimits, 'delaysMs' | 'costLookupAfterMs'>, Bound>
const LIVE_BOUNDS = { capacity: { minimum: 1, safe: true } } satisfies Record<'capacity', Bound>
const DEADLINE_BOUNDS = {
  openMs: { minimum: 0, safe: true },
  closeMs: { minimum: 0, safe: true },
  drainMs: { minimum: 0, safe: true },
  redeliverMs: { minimum: 0, safe: true },
} satisfies Record<keyof LiveDeadlines, Bound>
const REPLAY_RESEND_BOUNDS = { max: { minimum: 0, safe: true } } satisfies Record<
  keyof ReplayResend,
  Bound
>

function parseNumbers<K extends string>(
  value: unknown,
  group: string,
  bounds: Record<K, Bound>,
): Parsed<Readonly<Record<K, number>>> {
  if (!isRecord(value)) return { issues: [{ message: `${group} must be an object` }] }
  const numbers: Partial<Record<K, number>> = {}
  for (const name in bounds) {
    const input = fieldOf(value, name)
    const bound = bounds[name]
    if (input === undefined && bound.optional === true) continue
    if (
      typeof input !== 'number' ||
      !Number.isFinite(input) ||
      !(bound.safe ? Number.isSafeInteger(input) : Number.isInteger(input)) ||
      input < bound.minimum
    )
      return {
        issues: [
          {
            message: `${group}.${name} must be an integer of at least ${bound.minimum}${bound.safe ? ' within the safe range' : ''}`,
          },
        ],
      }
    numbers[name] = input
  }
  return { value: numbers as Readonly<Record<K, number>> }
}

const named = (value: unknown): value is string => typeof value === 'string' && value !== ''

function parseDelays(value: unknown, group: string): Parsed<readonly number[]> {
  return isDelayTable(value)
    ? { value: [...value] }
    : { issues: [{ message: `${group} must list integers of at least 1` }] }
}

function parseSchedule(value: unknown, group: string): Parsed<readonly number[]> {
  return isLookupSchedule(value)
    ? { value: [...value] }
    : { issues: [{ message: `${group} must list integers of at least 0, never decreasing` }] }
}

function parseRetry(value: unknown): Parsed<ConfiguredModelHostSettings['retry']> {
  const adoption = fieldOf(value, 'adoption')
  const owner = fieldOf(adoption, 'owner')
  const name = fieldOf(adoption, 'name')
  const revision = fieldOf(adoption, 'revision')
  const digest = fieldOf(adoption, 'digest')
  if (!named(owner) || !named(name) || !named(revision) || !named(digest))
    return { issues: [{ message: 'retry.adoption must name owner, name, revision and digest' }] }
  const replayResend = parseNumbers(
    fieldOf(value, 'replayResend'),
    'retry.replayResend',
    REPLAY_RESEND_BOUNDS,
  )
  if ('issues' in replayResend) return replayResend
  const sizeResend = parseNumbers(
    fieldOf(value, 'sizeResend'),
    'retry.sizeResend',
    REPLAY_RESEND_BOUNDS,
  )
  if ('issues' in sizeResend) return sizeResend
  try {
    const policy = parseRetryPolicy(fieldOf(value, 'policy'))
    return {
      value: {
        adoption: { owner, name, revision, digest },
        policy,
        replayResend: replayResend.value,
        sizeResend: sizeResend.value,
      },
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'not a retry policy'
    return { issues: [{ message: `retry.policy: ${reason}` }] }
  }
}

const runtimeOf = (
  runtime: Omit<ModelConfiguration, 'keepAlive' | 'unkeptDelaysMs'>,
  keepAlive: ModelConfiguration['keepAlive'],
  unkeptDelaysMs: ModelConfiguration['unkeptDelaysMs'],
): ModelConfiguration => ({
  ...runtime,
  ...(keepAlive === undefined ? {} : { keepAlive }),
  ...(unkeptDelaysMs === undefined ? {} : { unkeptDelaysMs }),
})

function parseConfig(value: unknown): Parsed<ConfiguredModelHostSettings> {
  const host = modelHostConfigSchema['~standard'].validate(fieldOf(value, 'host'))
  if ('issues' in host) return host
  const runtime = parseNumbers(fieldOf(value, 'runtime'), 'runtime', RUNTIME_BOUNDS)
  if ('issues' in runtime) return runtime
  const given = fieldOf(fieldOf(value, 'runtime'), 'keepAlive')
  const warmth =
    given === undefined
      ? { value: undefined }
      : parseNumbers(given, 'runtime.keepAlive', KEEP_ALIVE_BOUNDS)
  if ('issues' in warmth) return warmth
  const pauses = fieldOf(fieldOf(value, 'runtime'), 'unkeptDelaysMs')
  const unkept =
    pauses === undefined ? { value: undefined } : parseDelays(pauses, 'runtime.unkeptDelaysMs')
  if ('issues' in unkept) return unkept
  const results = parseNumbers(fieldOf(value, 'results'), 'results', RESULT_BOUNDS)
  if ('issues' in results) return results
  const delays = parseDelays(fieldOf(fieldOf(value, 'results'), 'delaysMs'), 'results.delaysMs')
  if ('issues' in delays) return delays
  const schedule = parseSchedule(
    fieldOf(fieldOf(value, 'results'), 'costLookupAfterMs'),
    'results.costLookupAfterMs',
  )
  if ('issues' in schedule) return schedule
  const retry = parseRetry(fieldOf(value, 'retry'))
  if ('issues' in retry) return retry
  const live = parseNumbers(fieldOf(value, 'live'), 'live', LIVE_BOUNDS)
  if ('issues' in live) return live
  const deadlines = parseNumbers(
    fieldOf(fieldOf(value, 'live'), 'deadlines'),
    'live.deadlines',
    DEADLINE_BOUNDS,
  )
  if ('issues' in deadlines) return deadlines
  return {
    value: {
      host: host.value,
      runtime: runtimeOf(runtime.value, warmth.value, unkept.value),
      results: { ...results.value, delaysMs: delays.value, costLookupAfterMs: schedule.value },
      retry: retry.value,
      live: { capacity: live.value.capacity, deadlines: deadlines.value },
    },
  }
}

export const configuredModelHostConfigSchema = {
  '~standard': { version: 1 as const, vendor: 'model-host-local', validate: parseConfig },
}
