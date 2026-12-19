import type { Context } from '@deepseek-ai/cordis'
import {
  sessionDomainOf,
  type DomainPresence,
  type HoldDomain,
  type SqlStorage,
  type StandAnswer,
  type StandDomain,
} from '@omne-harness/sql-contract'
import type { UnitPause } from './unit-interruptions.ts'

/** The gate a worker's session storage provides: the entry of the same worker asks for it by this name. */
export const UNIT_GATE_KEY = 'harness-server.unitGate'

export type UnitHold =
  | Readonly<{ kind: 'held' }>
  | Readonly<{ kind: 'refused' }>
  | Readonly<{ kind: 'elsewhere'; owner: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type UnitGate = Readonly<{
  hold(unit: Readonly<{ tenant: string; session: string }>): Promise<UnitHold>
}>

export const UNIT_PAUSE_KEY = 'harness-server.pausedRunEnd'

export type PausedRunEnd =
  | Readonly<{ kind: 'ended' | 'no-open-run' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type EndPausedRun = (
  unit: Readonly<{ tenant: string; session: string }>,
  pause: UnitPause,
) => Promise<() => Promise<PausedRunEnd>>

export function endPausedRunOf(ctx: Context): EndPausedRun | undefined {
  return ctx.get(UNIT_PAUSE_KEY, false) as EndPausedRun | undefined
}

export const UNIT_OPEN_RUN_KEY = 'harness-server.unitOpenRun'

export type OpenRunOf = (unit: Readonly<{ tenant: string; session: string }>) => Promise<boolean>

export function openRunOf(ctx: Context): OpenRunOf | undefined {
  return ctx.get(UNIT_OPEN_RUN_KEY, false) as OpenRunOf | undefined
}

/** The gate of a worker: a session never written is refused; else it is this process's once its storage holds it. */
export function gateOf(storage: SqlStorage): UnitGate | undefined {
  const { hold, present } = storage as { hold?: HoldDomain; present?: DomainPresence }
  if (hold === undefined) return undefined
  return {
    async hold({ tenant, session }) {
      const domain = {
        scope: { kind: 'tenant', tenant },
        transactionDomain: sessionDomainOf(tenant, session),
      } as const
      const there = await present?.(domain)
      if (there === 'missing') return { kind: 'refused' }
      if (there === 'unknown') return { kind: 'unavailable', diagnostic: 'unit_presence_unknown' }
      const answer = await hold(domain)
      if (answer.kind === 'opened') return { kind: 'held' }
      if (answer.kind === 'held') return { kind: 'elsewhere', owner: answer.owner }
      return answer
    },
  }
}

/** The gate the session storage of this process provided, when its storage holds units. */
export function unitGateOf(ctx: Context): UnitGate | undefined {
  return ctx.get(UNIT_GATE_KEY, false) as UnitGate | undefined
}

/** The domain the tenant unit is held by: the work of one tenant that runs on one process only. */
export const TENANT_UNIT_DOMAIN = 'unit/tenant'

export type TenantUnitGate = Readonly<{ hold(tenant: string): Promise<UnitHold> }>

/** The tenant unit of a worker: whether this process is the one that runs the tenant-wide work. */
export function tenantUnitOf(storage: SqlStorage): TenantUnitGate | undefined {
  const hold = (storage as { hold?: HoldDomain }).hold
  if (hold === undefined) return undefined
  return {
    async hold(tenant) {
      const answer = await hold({
        scope: { kind: 'tenant', tenant },
        transactionDomain: TENANT_UNIT_DOMAIN,
      })
      if (answer.kind === 'opened') return { kind: 'held' }
      if (answer.kind === 'held') return { kind: 'elsewhere', owner: answer.owner }
      return answer
    },
  }
}

export function ownsTenantOf(storage: SqlStorage | undefined) {
  const gate = storage === undefined ? undefined : tenantUnitOf(storage)
  return async (tenant: string): Promise<boolean> => {
    if (gate === undefined) return true
    return gate.hold(tenant).then(
      answer => answer.kind === 'held',
      () => false,
    )
  }
}

export type TenantStand = (tenant: string, ownerGone: boolean) => Promise<StandAnswer>

export function tenantStandOf(storage: SqlStorage): TenantStand | undefined {
  const stand = (storage as { stand?: StandDomain }).stand
  if (stand === undefined) return undefined
  return (tenant, ownerGone) =>
    stand({ scope: { kind: 'tenant', tenant }, transactionDomain: TENANT_UNIT_DOMAIN }, ownerGone)
}

export const TENANT_GATE_KEY = 'harness-server.tenantGate'

export type TenantGate = (tenant: string, ownerGone: boolean) => Promise<UnitHold>

export function tenantGateOf(ctx: Context): TenantGate | undefined {
  return ctx.get(TENANT_GATE_KEY, false) as TenantGate | undefined
}

export const SYSTEM_UNIT_DOMAIN = 'unit/system'

export type SystemUnitGate = Readonly<{ hold(): Promise<UnitHold> }>

/** The system unit of a worker: whether this process is the one that runs the work of the system scope. */
export function systemUnitOf(storage: SqlStorage): SystemUnitGate | undefined {
  const hold = (storage as { hold?: HoldDomain }).hold
  if (hold === undefined) return undefined
  return {
    async hold() {
      const answer = await hold({
        scope: { kind: 'system' },
        transactionDomain: SYSTEM_UNIT_DOMAIN,
      })
      if (answer.kind === 'opened') return { kind: 'held' }
      if (answer.kind === 'held') return { kind: 'elsewhere', owner: answer.owner }
      return answer
    },
  }
}

export function ownsSystemOf(storage: SqlStorage): () => Promise<boolean> {
  const gate = systemUnitOf(storage)
  return async () => {
    if (gate === undefined) return true
    return gate.hold().then(
      answer => answer.kind === 'held',
      () => false,
    )
  }
}
