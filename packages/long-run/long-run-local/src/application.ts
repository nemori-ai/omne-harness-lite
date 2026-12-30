import { createLongRuns, type Deps } from '@omne-harness/long-run'
import type { LongRunReconciling, LongRuns, LongRunTelling } from '@omne-harness/long-run-contract'
import { createLifetime, guarded } from './lifetime.ts'
import { longRunPolicySchema } from './policy.ts'
import { createSqlLongRunStore, type LongRunSqlOptions } from './storage/store.ts'

export type Timers = Readonly<{ after(delayMs: number, fire: () => void): () => void }>

export type LongRunLocalOptions = Readonly<{
  /** Parsed against the policy schema. A missing or invalid value refuses to load. */
  policy: unknown
  sql: LongRunSqlOptions &
    Readonly<{
      /** Every tenant that may have books now. Null: not known now, so nothing is looked at. */
      tenants(): Promise<readonly string[] | null>
    }>
  ports: Omit<Deps, 'store' | 'hints' | 'clock' | 'limits'> &
    Readonly<{
      /** Whether this process looks after what the books of the tenant owe. */
      owns(tenant: string): Promise<boolean>
    }>
  clock: Deps['clock']
  timers: Timers
  report?: (error: unknown) => void
}>

export type LongRunLocalApplication = Readonly<{
  longRuns: LongRuns
  telling: LongRunTelling
  reconciling: LongRunReconciling
  /** Another process wrote a book of this tenant. */
  elsewhere(tenant: string): void
  /** Stops admitting, then lets what is in flight end. A book stays as it is. */
  close(): Promise<void>
}>

const STOPPED = { kind: 'basis-unavailable' } as const
const AWAY = { kind: 'unavailable' } as const

export async function createLongRunLocalApplication(
  options: LongRunLocalOptions,
): Promise<LongRunLocalApplication> {
  const policy = longRunPolicySchema.parse(options.policy)
  const report = options.report ?? (() => {})
  const lifetime = createLifetime()
  const { owns, changes, ...ports } = options.ports
  const { clock, timers } = options
  /** When each tenant is looked at next. A tenant that is not here has not been looked at yet. */
  const next = new Map<string, string | null>()
  const soon = (tenant: string) => void next.delete(tenant)

  const registry = createLongRuns({
    ...ports,
    store: createSqlLongRunStore(options.sql),
    clock,
    limits: policy.limits,
    hints: { wake: soon },
    changes: {
      changed(tenant, session) {
        soon(tenant)
        changes?.changed(tenant, session)
      },
    },
  })

  async function reconcile(tenant: string): Promise<string | null> {
    if (!(await owns(tenant))) return clock.now()
    return registry.reconciling.reconcile(tenant)
  }
  async function pass(tenant: string): Promise<void> {
    const at = next.get(tenant)
    if (at === null || (at !== undefined && Date.parse(at) > Date.parse(clock.now()))) return
    next.set(tenant, null)
    const due = await reconcile(tenant).catch(error => {
      report(error)
      return clock.now()
    })
    // What was written while this went on is looked at again; its place in the map is gone by now.
    if (next.has(tenant)) next.set(tenant, due)
  }
  async function scan(): Promise<void> {
    const tenants = await options.sql.tenants()
    await Promise.all((tenants ?? []).map(pass))
  }

  let cancel = (): void => {}
  const schedule = () => {
    cancel = timers.after(policy.reconcileIntervalMs, () => {
      if (lifetime.stopping()) return
      lifetime.keep(scan()).catch(report)
      schedule()
    })
  }
  schedule()

  let closing: Promise<void> | undefined
  return {
    longRuns: guarded(registry.longRuns, lifetime, STOPPED),
    telling: {
      ...guarded(registry.telling, lifetime, AWAY),
      ending: guarded({ ending: registry.telling.ending }, lifetime, STOPPED).ending,
    },
    reconciling: guarded({ reconcile }, lifetime, null),
    elsewhere(tenant) {
      registry.forget(tenant)
      soon(tenant)
    },
    close() {
      closing ??= lifetime.drain().then(() => cancel())
      return closing
    },
  }
}
