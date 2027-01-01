import type { Context } from '@deepseek-ai/cordis'
import { ask, deployment } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { PORTS_POINT, type PortEffect, type PortItem } from '@omne-harness/plugin-host-local'

/** A port nobody lends now may be of any kind: it counts as one that can do more than read. */
export function portEffect(ctx: Context, port: string): PortEffect {
  const registry = (ctx.get(dynamisKey) as DynamisService | undefined)?.registry()
  const lent = registry && ask<PortItem>(registry, PORTS_POINT, port, deployment)
  return lent?.kind === 'one' ? (lent.entry.item.effect ?? 'other') : 'other'
}
