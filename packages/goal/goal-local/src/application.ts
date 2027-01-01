import {
  createGoals,
  type Clock,
  type GoalAuthority,
  type GoalCalls,
  type GoalCards,
  type GoalDecisions,
  type GoalHistory,
  type GoalChanges,
  type GoalClosures,
  type GoalExamining,
  type GoalJudging,
  type GoalSessions,
} from '@omne-harness/goal'
import type {
  GoalChecking,
  GoalReconciling,
  GoalStanding,
  Goals,
} from '@omne-harness/goal-contract'
import { createLooks } from './looks.ts'
import { parsePolicy } from './policy.ts'
import { staysQuiet, type FoundQuiet } from './quiet.ts'
import { createSqlGoalStore, type GoalSqlOptions } from './storage/store.ts'
import { alone, inTurn } from './turn.ts'

export type Timers = Readonly<{ after(delayMs: number, fire: () => void): () => void }>

export type GoalLocalOptions = Readonly<{
  /** Parsed against the policy schema. A missing or invalid value refuses to load. */
  policy: unknown
  sql: GoalSqlOptions &
    Readonly<{
      /** Every tenant that may hold goals now. Null: not known now, so nothing is scanned. */
      tenants(): Promise<readonly string[] | null>
    }>
  ports: Readonly<{
    authority: GoalAuthority
    sessions: GoalSessions
    cards: GoalCards
    calls: GoalCalls
    history: GoalHistory
    decisions: GoalDecisions
    judging: GoalJudging
    examining: GoalExamining
    changes?: GoalChanges
    closures?: GoalClosures
    owns?: (tenant: string) => Promise<boolean>
  }>
  clock: Clock
  timers: Timers
  report?: (error: unknown) => void
}>

export type GoalLocalApplication = Readonly<{
  goals: Goals
  checking: GoalChecking
  reconciling: GoalReconciling
  standing: GoalStanding
  /** Hands over what every tenant's goals still owe. Runs at start and on an interval, so a lost wake-up is made up. */
  scan(): Promise<void>
  /** Stops admitting, lets what is in flight end, then stops the scans. No goal is settled by closing. */
  close(): Promise<void>
}>

const STOPPED = { kind: 'basis-unavailable' } as const

function createLifetime() {
  const pending = new Set<Promise<unknown>>()
  let stopping = false
  let changes = 0
  const keep = <T>(work: Promise<T>): Promise<T> => {
    pending.add(work)
    const done = () => void pending.delete(work)
    work.then(done, done)
    return work
  }
  return {
    get stopping() {
      return stopping
    },
    get changes() {
      return changes
    },
    keep,
    track<T>(work: Promise<T>): Promise<T> {
      changes += 1
      const done = () => void (changes += 1)
      work.then(done, done)
      return keep(work)
    },
    async drain(): Promise<void> {
      stopping = true
      await Promise.allSettled(pending)
    },
  }
}

type Lifetime = ReturnType<typeof createLifetime>

/** Wraps every operation of a face: once the stop began it answers `stopped`, and it is counted while it runs. */
function guarded<F extends object>(face: F, lifetime: Lifetime, stopped: unknown): F {
  const wrapped: Record<string, unknown> = {}
  for (const [name, operation] of Object.entries(face)) {
    const run = operation as (...args: unknown[]) => Promise<unknown>
    wrapped[name] = (...args: unknown[]) =>
      lifetime.stopping ? Promise.resolve(stopped) : lifetime.track(run(...args))
  }
  return wrapped as F
}

export async function createGoalLocalApplication(
  options: GoalLocalOptions,
): Promise<GoalLocalApplication> {
  const policy = parsePolicy(options.policy)
  const report = options.report ?? (() => {})
  const { timers } = options
  const lifetime = createLifetime()
  const store = createSqlGoalStore(options.sql)
  const woken = new Set<string>()

  /** One pass per tenant at a time: a wake-up that comes while one is asked for is covered by it. */
  function wake(tenant: string): void {
    if (lifetime.stopping || woken.has(tenant)) return
    woken.add(tenant)
    timers.after(policy.reconcileIntervalMs, () => {
      woken.delete(tenant)
      if (!lifetime.stopping) lifetime.track(reconcile(tenant)).catch(report)
    })
  }

  const { owns = () => Promise.resolve(true), ...ports } = options.ports
  const registry = createGoals({
    ...ports,
    store,
    clock: options.clock,
    limits: policy.limits,
    hints: { wake },
    hands: owns,
  })
  const {
    reconcile: settle,
    look,
    observe,
    compacted,
    begun,
    reran,
    of,
    standings,
    ...goals
  } = registry
  const looks = createLooks(look)
  const started = new Set<string>()
  const reconcile = inTurn(async (tenant: string): Promise<void> => {
    if (!lifetime.stopping && (await owns(tenant))) await settle(tenant)
  })

  const quiet = new Map<string, FoundQuiet>()

  async function start(tenant: string): Promise<void> {
    if (started.has(tenant)) return
    const mine = await owns(tenant)
    started.add(tenant)
    if (mine) await looks.now(tenant)
  }

  async function pass(tenant: string): Promise<void> {
    await start(tenant)
    await looks.again(tenant)
    const { changes } = lifetime
    if (staysQuiet(quiet.get(tenant), changes)) return
    const owing = await store.owing(tenant)
    if (owing.kind === 'unavailable' || owing.value.length > 0) return reconcile(tenant)
    quiet.set(tenant, changes)
  }

  type Tenants = readonly string[] | null
  const looking =
    (list: () => Promise<Tenants>, one: (tenant: string) => Promise<unknown>) => async () => {
      const tenants = (await list()) ?? []
      await Promise.all(tenants.map(tenant => lifetime.keep(one(tenant))))
    }
  const list = (): Promise<Tenants> => options.sql.tenants()
  const scan = looking(list, pass)
  const scanTheRest = looking(alone<void, Tenants>(list), alone(pass))

  let cancelPeriodic = (): void => {}
  const schedule = () => {
    cancelPeriodic = timers.after(policy.reconcileIntervalMs, () => {
      if (lifetime.stopping) return
      lifetime.keep(scanTheRest()).catch(report)
      schedule()
    })
  }

  let closing: Promise<void> | undefined
  await scan()
  schedule()
  return {
    goals: guarded(goals, lifetime, STOPPED),
    checking: guarded({ observe, compacted, begun, reran }, lifetime, STOPPED),
    standing: guarded({ of, standings }, lifetime, { kind: 'unavailable' }),
    reconciling: {
      reconcile: tenant =>
        lifetime.stopping ? Promise.resolve() : lifetime.track(reconcile(tenant)),
      look: (tenant, session) =>
        lifetime.stopping ? Promise.resolve() : lifetime.keep(looks.now(tenant, session)),
    },
    scan,
    close() {
      closing ??= (async () => {
        await lifetime.drain()
        cancelPeriodic()
      })()
      return closing
    },
  }
}
