import type { RepeatPolicy } from './repeats.ts'

export type SchedulingPolicy = Readonly<{
  command: Readonly<{ retriesOnChanged: number }>
  advance: Readonly<{ retryDelaysMs: readonly [number, ...number[]] }>
  recoveryScan: Readonly<{
    periodMs: number
    pageSize: number
    startupRetryDelaysMs: readonly [number, ...number[]]
    /** After how many checks in a row without an answer a session is said to be stuck; the scan goes on asking. */
    unansweredChecks: number
  }>
  pendingResolution: Readonly<{ retryIntervalMs: number; maxAttempts: number }>
  controlReplay: RepeatPolicy
  cascade: RepeatPolicy
}>

export type SessionConfiguration = Readonly<{ policy: SchedulingPolicy }>

const REPEATS: RepeatPolicy = Object.freeze({
  intervalMs: 10000,
  steadyRepeats: 6,
  multiplier: 2,
  maxIntervalMs: 300000,
})

export const defaultSchedulingPolicy: SchedulingPolicy = Object.freeze({
  command: Object.freeze({ retriesOnChanged: 3 }),
  advance: Object.freeze({ retryDelaysMs: Object.freeze([1000, 5000, 30000] as const) }),
  recoveryScan: Object.freeze({
    periodMs: 30000,
    pageSize: 100,
    startupRetryDelaysMs: Object.freeze([1000, 5000, 30000] as const),
    unansweredChecks: 10,
  }),
  pendingResolution: Object.freeze({ retryIntervalMs: 5000, maxAttempts: 60 }),
  controlReplay: REPEATS,
  cascade: Object.freeze({ ...REPEATS }),
})

export class SessionConfigurationError extends Error {
  readonly field: string
  constructor(field: string, reason: string) {
    super(`invalid session configuration at ${field}: ${reason}`)
    this.name = 'SessionConfigurationError'
    this.field = field
  }
}

type Rule = 'count' | 'interval'

const NUMERIC_FIELDS: readonly (readonly [string, Rule])[] = [
  ['command.retriesOnChanged', 'count'],
  ['recoveryScan.periodMs', 'interval'],
  ['recoveryScan.pageSize', 'count'],
  ['recoveryScan.unansweredChecks', 'count'],
  ['pendingResolution.retryIntervalMs', 'interval'],
  ['pendingResolution.maxAttempts', 'count'],
  ['controlReplay.intervalMs', 'interval'],
  ['controlReplay.steadyRepeats', 'count'],
  ['controlReplay.multiplier', 'interval'],
  ['controlReplay.maxIntervalMs', 'interval'],
  ['cascade.intervalMs', 'interval'],
  ['cascade.steadyRepeats', 'count'],
  ['cascade.multiplier', 'interval'],
  ['cascade.maxIntervalMs', 'interval'],
]

const DELAY_SEQUENCES = ['advance.retryDelaysMs', 'recoveryScan.startupRetryDelaysMs'] as const

function at(root: unknown, path: string): unknown {
  let value = root
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined
    value = (value as Readonly<Record<string, unknown>>)[key]
  }
  return value
}

function refusal(value: unknown, rule: Rule): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'not a finite number'
  if (value < 0) return 'negative'
  if (rule === 'count' && !Number.isSafeInteger(value)) return 'not an integer'
  if (value === 0) return 'zero'
  return null
}

export function checkSessionConfiguration(configuration: unknown): SessionConfiguration {
  const policy = at(configuration, 'policy')
  if (typeof policy !== 'object' || policy === null)
    throw new SessionConfigurationError('policy', 'missing')
  for (const [path, rule] of NUMERIC_FIELDS) {
    const reason = refusal(at(policy, path), rule)
    if (reason !== null) throw new SessionConfigurationError(`policy.${path}`, reason)
  }
  for (const path of DELAY_SEQUENCES) {
    const delays = at(policy, path)
    if (!Array.isArray(delays) || delays.length === 0)
      throw new SessionConfigurationError(`policy.${path}`, 'empty or not a sequence')
    delays.forEach((delay: unknown, index) => {
      const reason = refusal(delay, 'interval')
      if (reason !== null)
        throw new SessionConfigurationError(`policy.${path}.${String(index)}`, reason)
    })
  }
  return configuration as SessionConfiguration
}
