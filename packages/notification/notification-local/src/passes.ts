import type { NotificationStore, StandingItems } from '@omne-harness/notification'
import type { TenantId } from '@omne-harness/notification-contract'
import type { Timers } from './hints.ts'

const RETRY_CAP_ROUNDS = 8

type Pass = 'pull' | 'deliver'
type Committed = (name: string, tenant: TenantId, command: unknown, value: unknown) => void

function createRetries(timers: Timers, baseMs: number, again: (key: string) => void) {
  const missed = new Set<string>()
  const waits = new Map<string, { failures: number; cancel: (() => void) | null }>()
  return {
    miss: (key: string) => void missed.add(key),
    passed(key: string) {
      const wait = waits.get(key)
      if (!missed.delete(key)) {
        wait?.cancel?.()
        waits.delete(key)
        return
      }
      if (wait !== undefined && wait.cancel !== null) return
      const failures = wait?.failures ?? 0
      const delay = Math.min(baseMs * 2 ** failures, baseMs * RETRY_CAP_ROUNDS)
      const cancel = timers.after(delay, () => {
        waits.set(key, { failures: failures + 1, cancel: null })
        again(key)
      })
      waits.set(key, { failures, cancel })
    },
    stop() {
      for (const wait of waits.values()) wait.cancel?.()
      waits.clear()
    },
  }
}

function watched(
  store: NotificationStore,
  miss: (tenant: TenantId) => void,
  committed: Committed,
): NotificationStore {
  const wrapped: Record<string, unknown> = {}
  for (const [name, member] of Object.entries(store)) {
    if (typeof member !== 'function') continue
    const call = member as (
      tenant: TenantId,
      ...rest: unknown[]
    ) => Promise<{ kind: string; value?: unknown }>
    wrapped[name] = async (tenant: TenantId, ...rest: unknown[]) => {
      const answer = await call(tenant, ...rest)
      if (answer.kind === 'committed') committed(name, tenant, rest[0], answer.value)
      else if (answer.kind !== 'read') miss(tenant)
      return answer
    }
  }
  return { ...store, ...wrapped } as NotificationStore
}

const blocksChanged = (name: string, value: unknown): boolean => {
  if (name === 'noteStrategyFailure') return true
  const { kind, plan } = (value ?? {}) as { kind?: string; plan?: { kind?: string } }
  return name === 'recordDelivery' && kind === 'recorded' && plan?.kind === 'stop'
}

/** The passes of a tenant, pull and delivery apart: one that could not read or commit something comes again after a wait that doubles up to a cap, and what a pass wrote that changes this group's own standing items starts the delivery once more. */
export function createPasses(
  timers: Timers,
  baseMs: number,
  owns: (tenant: TenantId) => Promise<boolean>,
  again: () => Readonly<Record<Pass, (tenant: TenantId) => void>>,
  standingChanged: (tenant: TenantId) => void,
) {
  const keyOf = (pass: Pass, tenant: TenantId) => JSON.stringify([pass, tenant])
  const retries = createRetries(timers, baseMs, key => {
    const [pass, tenant] = JSON.parse(key) as [Pass, TenantId]
    again()[pass](tenant)
  })
  const down = new Map<string, boolean>()
  return {
    async run<T>(pass: Pass, tenant: TenantId, work: () => Promise<T>): Promise<T | null> {
      const key = keyOf(pass, tenant)
      try {
        return (await owns(tenant)) ? await work() : null
      } catch (error) {
        retries.miss(key)
        throw error
      } finally {
        retries.passed(key)
      }
    },
    deliveryStore: (store: NotificationStore): NotificationStore =>
      watched(
        store,
        tenant => retries.miss(keyOf('deliver', tenant)),
        (name, tenant, _command, value) => {
          if (blocksChanged(name, value)) standingChanged(tenant)
        },
      ),
    deliveryStanding: (standing: StandingItems): StandingItems => ({
      async read(tenant) {
        const read = await standing.read(tenant)
        if (read.kind === 'unknown') retries.miss(keyOf('deliver', tenant))
        return read
      },
    }),
    pullStore: (store: NotificationStore): NotificationStore =>
      watched(
        store,
        tenant => retries.miss(keyOf('pull', tenant)),
        (name, tenant, command) => {
          if (name !== 'setPullState') return
          const { state } = command as { state: { source: string; downSince: string | null } }
          const key = JSON.stringify([tenant, state.source])
          const now = state.downSince !== null
          const isOther = (down.get(key) ?? false) !== now
          down.set(key, now)
          if (isOther) standingChanged(tenant)
        },
      ),
    stop: retries.stop,
  }
}

export function wakingOnDestination(
  store: NotificationStore,
  wake: (tenant: TenantId) => void,
): NotificationStore {
  return {
    ...store,
    async destination(tenant, command) {
      const answer = await store.destination(tenant, command)
      if (answer.kind === 'committed') wake(tenant)
      return answer
    },
  }
}
