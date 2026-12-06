import type { Context } from '@deepseek-ai/cordis'
import { sessionDomainOf, type HoldDomain, type SqlStorage } from '@omne-harness/sql-contract'

/** The gate a worker's session storage provides: the entry of the same worker asks for it by this name. */
export const UNIT_GATE_KEY = 'harness-server.unitGate'

export type UnitHold =
  | Readonly<{ kind: 'held' }>
  | Readonly<{ kind: 'elsewhere'; owner: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type UnitGate = Readonly<{
  hold(unit: Readonly<{ tenant: string; session: string }>): Promise<UnitHold>
}>

/** The gate of a worker: a session is this process's once its storage holds the domain of that session. */
export function gateOf(storage: SqlStorage): UnitGate | undefined {
  const hold = (storage as { hold?: HoldDomain }).hold
  if (hold === undefined) return undefined
  return {
    async hold({ tenant, session }) {
      const answer = await hold({
        scope: { kind: 'tenant', tenant },
        transactionDomain: sessionDomainOf(tenant, session),
      })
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
