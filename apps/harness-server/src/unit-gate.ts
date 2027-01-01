import type { Context } from '@deepseek-ai/cordis'
import {
  sessionDomainOf,
  type HoldAnswer,
  type SqlStorage,
  type StandAnswer,
} from '@omne-harness/sql-contract'
import type { UnitPeers } from '@omne-harness/sqlite-provider'
import { unitsOf } from '@omne-harness/sqlite-provider/cordis'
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
  leaveNow(unit: Readonly<{ tenant: string; session: string }>): Promise<boolean>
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

export const UNIT_WATCHING_KEY = 'harness-server.unitWatching'

export type UnitWatching = Readonly<{
  watched(unit: string): boolean
  onUnwatched(listener: (unit: string) => void): () => void
}>

export function unitWatchingOf(ctx: Context): UnitWatching | undefined {
  return ctx.get(UNIT_WATCHING_KEY, false) as UnitWatching | undefined
}

/** The gate of a worker: a session never written is refused; else it is this process's once its storage holds it. */
export function gateOf(storage: SqlStorage): UnitGate {
  const { hold, present, leaveNow } = unitsOf(storage)
  const domainOf = ({ tenant, session }: Readonly<{ tenant: string; session: string }>) =>
    ({
      scope: { kind: 'tenant', tenant },
      transactionDomain: sessionDomainOf(tenant, session),
    }) as const
  return {
    leaveNow: unit => leaveNow(domainOf(unit)),
    async hold(unit) {
      const domain = domainOf(unit)
      const there = await present(domain)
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

export type TenantUnitGate = Readonly<{
  hold(tenant: string): Promise<UnitHold>
  holder(tenant: string): ReturnType<UnitPeers['holderOf']>
}>

/** The tenant unit of a worker: whether this process is the one that runs the tenant-wide work. */
export function tenantUnitOf(
  storage: SqlStorage,
  saw: (tenant: string, answer: HoldAnswer) => void = () => undefined,
): TenantUnitGate {
  const { hold, peers } = unitsOf(storage)
  const unitOf = (tenant: string) =>
    ({ scope: { kind: 'tenant', tenant }, transactionDomain: TENANT_UNIT_DOMAIN }) as const
  return {
    holder: tenant => peers.holderOf(unitOf(tenant)),
    async hold(tenant) {
      const answer = await hold(unitOf(tenant))
      saw(tenant, answer)
      if (answer.kind === 'opened') return { kind: 'held' }
      if (answer.kind === 'held') return { kind: 'elsewhere', owner: answer.owner }
      return answer
    },
  }
}

export function ownsTenantOf(storage: SqlStorage, saw?: Parameters<typeof tenantUnitOf>[1]) {
  const gate = tenantUnitOf(storage, saw)
  return async (tenant: string): Promise<boolean> =>
    gate.hold(tenant).then(
      answer => answer.kind === 'held',
      () => false,
    )
}

export type TenantStand = (tenant: string, ownerGone: boolean) => Promise<StandAnswer>

export function tenantStandOf(storage: SqlStorage): TenantStand {
  const { stand } = unitsOf(storage)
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
export function systemUnitOf(storage: SqlStorage): SystemUnitGate {
  const { hold } = unitsOf(storage)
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
  return async () =>
    gate.hold().then(
      answer => answer.kind === 'held',
      () => false,
    )
}
