import type { Context } from '@deepseek-ai/cordis'
import { tenantUnitsKey, type TenantUnits } from './units.ts'

/** Each tenant another process committed in, for a change feed of this process; nothing without tenant units. */
export function elsewhereOf(ctx: Context): TenantUnits['elsewhere'] {
  const units = ctx.get(tenantUnitsKey, false) as TenantUnits | undefined
  return told => units?.elsewhere(told) ?? (() => undefined)
}

/** Two subscriptions ended as one. */
export const bothEnded =
  (first: () => void, second: () => void): (() => void) =>
  () => {
    first()
    second()
  }
