import type { Context, Plugin } from '@deepseek-ai/cordis'
import { decodeAgentToolDeliveryMaterial } from '@omne-harness/agent'
import {
  agentJournalEntriesKey,
  agentJournalKey,
  agentMaterialsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { fail } from '@omne-harness/operation-result'
import {
  createSessionToolLogConsumptionPlugin,
  type SessionToolLogConsumptionConfig,
  type ToolLogTarget,
  sessionExecutionStatusKey,
} from '@omne-harness/session-adapters/cordis'
import {
  sessionKey,
  sessionTransactionsKey,
  sessionWorkPrincipalsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'

type Consume = ReturnType<typeof createSessionToolLogConsumptionPlugin>['consume']
type Coordinator = ReturnType<typeof coordinatorPrincipalsOf>
const current = new WeakMap<Context, Consume>()
const coordinators = new WeakMap<Context, Coordinator>()

export function consumeSessionToolLog(ctx: Context, target: ToolLogTarget): ReturnType<Consume> {
  const consume = current.get(ctx.root)
  return consume === undefined
    ? Promise.resolve(
        fail({
          kind: 'unavailable',
          owner: 'session-ad06',
          diagnostic: 'no active consumption row',
        }),
      )
    : consume(target)
}

/** Takes what an execution of a session has written of its calls into the state of the session, as its coordinator. */
export async function catchUpSessionToolLog(
  ctx: Context,
  { tenant, session, execution }: Omit<ToolLogTarget, 'principal'>,
): Promise<void> {
  const principal = await coordinators.get(ctx.root)?.({ tenant, session })
  if (principal === undefined || 'failure' in principal) return
  await consumeSessionToolLog(ctx, { principal: principal.ok, tenant, session, execution })
}

const INJECTS = [
  sessionWorkPrincipalsKey,
  sessionKey,
  agentJournalKey,
  sessionExecutionStatusKey,
  agentJournalEntriesKey,
  agentMaterialsKey,
  sessionTransactionsKey,
]

const plugin: Plugin.Object<SessionToolLogConsumptionConfig | undefined> = {
  name: 'session-ad06',
  inject: INJECTS,
  async apply(ctx: Context, config) {
    const coordinator = coordinatorPrincipalsOf(ctx)
    const consumption = createSessionToolLogConsumptionPlugin({
      toolDeliveries: decodeAgentToolDeliveryMaterial,
      coordinator,
    })
    ctx.effect(() => {
      current.set(ctx.root, consumption.consume)
      coordinators.set(ctx.root, coordinator)
      return () => {
        if (current.get(ctx.root) === consumption.consume) current.delete(ctx.root)
        if (coordinators.get(ctx.root) === coordinator) coordinators.delete(ctx.root)
      }
    })
    await ctx.plugin(consumption.plugin, config)
  },
}

export const sessionAd06Row = defineRow({
  row: 'session-ad06',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: INJECTS, sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin,
})
