import type { HoldAnswer, StandAnswer } from '@omne-harness/sql-contract'

export type TenantHolds = Readonly<{
  saw(tenant: string, answer: HoldAnswer | StandAnswer): void
  since(tenant: string): number | undefined
}>

/** Since when this process has held each tenant unit without a break. Another epoch means that it was let go meanwhile. */
export function tenantHolds(now: () => number): TenantHolds {
  const held = new Map<string, Readonly<{ epoch: number; sinceMs: number }>>()
  return {
    saw(tenant, answer) {
      if (answer.kind === 'held') held.delete(tenant)
      else if (answer.kind === 'opened' && held.get(tenant)?.epoch !== answer.epoch)
        held.set(tenant, { epoch: answer.epoch, sinceMs: now() })
    },
    since: tenant => held.get(tenant)?.sinceMs,
  }
}
