import type { DispatchReconciling, Dispatching, TenantId } from '@omne-harness/dispatch-contract'
import {
  createDispatching,
  type AgentDefinitions,
  type Clock,
  type ContextCopies,
  type DispatchAuthority,
  type DispatchReports,
  type DispatchSessions,
  type IsolationPorts,
  type ModelChoices,
  type OwnPermissions,
  type ReportWaits,
} from '@omne-harness/dispatch'
import { parsePolicy } from './policy.ts'
import { createSqlDispatchStore, type DispatchSqlOptions } from './storage/store.ts'
import { alone, inTurn } from './turn.ts'

export type Timers = Readonly<{ after(delayMs: number, fire: () => void): () => void }>

export type DispatchLocalOptions = Readonly<{
  /** Parsed against the policy schema. A missing or invalid value refuses to load. */
  policy: unknown
  sql: DispatchSqlOptions &
    Readonly<{
      /** Every tenant that may hold dispatches now. Null: not known now, so nothing is scanned. */
      tenants(): Promise<readonly TenantId[] | null>
    }>
  ports: Readonly<{
    authority: DispatchAuthority
    sessions: DispatchSessions
    waits: ReportWaits
    copies: ContextCopies
    definitions: AgentDefinitions
    models: ModelChoices
    permissions: OwnPermissions
    reports?: DispatchReports
    isolation?: () => IsolationPorts | null
    owns?: (tenant: TenantId) => Promise<boolean>
  }>
  clock: Clock
  timers: Timers
  report?: (error: unknown) => void
}>

export type DispatchLocalApplication = Readonly<{
  dispatching: Dispatching
  reconciling: DispatchReconciling
  /** Takes the steps that are due for every tenant. Runs at start and on an interval, so a lost wake-up is made up. */
  scan(): Promise<void>
  /** Stops admitting, lets what is in flight end, then stops the scans. No dispatch is cancelled and no session is archived. */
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

export async function createDispatchLocalApplication(
  options: DispatchLocalOptions,
): Promise<DispatchLocalApplication> {
  const policy = parsePolicy(options.policy)
  const report = options.report ?? (() => {})
  const { timers } = options
  const lifetime = createLifetime()
  const store = createSqlDispatchStore(options.sql)
  const woken = new Set<TenantId>()

  /** One pass per tenant at a time: a wake-up that comes while one is asked for is covered by it. */
  function wake(tenant: TenantId): void {
    if (lifetime.stopping || woken.has(tenant)) return
    woken.add(tenant)
    timers.after(0, () => {
      woken.delete(tenant)
      if (!lifetime.stopping) lifetime.track(reconcile(tenant)).catch(report)
    })
  }

  const { owns = () => Promise.resolve(true), ...ports } = options.ports
  const registry = createDispatching({
    ...ports,
    store,
    clock: options.clock,
    limits: { maxOpen: policy.maxOpen },
    hints: { wake },
  })
  const { advance, reconcile: settle, dispatcherArchived, callClosed, ...dispatching } = registry
  const reconcile: typeof settle = inTurn(async tenant => {
    if (lifetime.stopping) return 'unavailable'
    return (await owns(tenant)) ? settle(tenant) : 'done'
  })

  const quiet = new Set<string>()
  let still = lifetime.changes

  async function pass(tenant: TenantId): Promise<void> {
    const startChanges = lifetime.changes
    if (still !== startChanges) quiet.clear()
    still = startChanges
    const key = JSON.stringify(tenant)
    if (quiet.has(key)) return
    const open = await store.unfinished(tenant)
    if (open.kind !== 'read' || open.value.length > 0) return void (await reconcile(tenant))
    if (lifetime.changes === startChanges) quiet.add(key)
  }

  type Tenants = readonly TenantId[] | null
  const looking =
    (list: () => Promise<Tenants>, one: (tenant: TenantId) => Promise<unknown>) => async () => {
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
    dispatching: guarded(dispatching, lifetime, STOPPED),
    reconciling: {
      advance: (tenant, id) =>
        lifetime.stopping ? Promise.resolve() : lifetime.track(advance(tenant, id)),
      ...guarded({ reconcile, dispatcherArchived, callClosed }, lifetime, 'unavailable'),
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
