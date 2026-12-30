import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { modelRuntimeKey } from '@omne-harness/model-cordis-contract/cordis'
import {
  MODELS_CONSUMER,
  MODELS_ASKER_CONSUMER,
  callWait,
  createCallBridge,
  createModelsAsking,
  createModelsReceiver,
  type CallWaits,
} from '@omne-harness/model-tools'
import { fail } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import type { ToolCallId } from '@omne-harness/tool-contract'
import { toolCommandsKey, toolInstanceHostKey } from '@omne-harness/tool-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { monotonicClock } from '../../shutdown.ts'
import { mountDecisionRoute } from '../tool-runtime/decision-routes.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { decidedViewExemplar } from './exemplar.ts'
import { modelToolsHolder, type ModelToolsHolder } from './holder.ts'
import { modelsPortEntry } from './models-port.ts'

const OWNER = 'harness-server/model-tools'
/** A generation takes minutes; one the plugin never comes back for is let go after this. */
const GENERATION_KEPT_MS = 30 * 60_000
const UNAVAILABLE: CallWaits = { kind: 'unavailable' }

/** The call that made a Model call, as Tool keeps it: read as the work principal of its session. */
function callOf(ctx: Context) {
  return async (
    tenant: TenantId,
    consumer: { work: string; position: string },
  ): Promise<CallWaits> => {
    const commands = ctx.get(toolCommandsKey)
    const work = toolRuntimeHolder(ctx).workPrincipals()
    if (commands === undefined || work === undefined) return UNAVAILABLE
    const issued = await work.forSession({
      actor: 'coordinator',
      tenant,
      session: consumer.work as SessionId,
    })
    if ('failure' in issued)
      return issued.failure.kind === 'denied' ? { kind: 'read', value: null } : UNAVAILABLE
    const read = await commands.loadRecovery({
      principal: issued.ok,
      tenant,
      call: consumer.position as ToolCallId,
    })
    if ('failure' in read) {
      const { failure } = read
      const unknown = failure.kind === 'invalid' && failure.reason === 'unknown-call'
      return unknown ? { kind: 'read', value: null } : UNAVAILABLE
    }
    const { state, waits } = read.ok
    return { kind: 'read', value: { settled: state.phase === 'settled', waits } }
  }
}

/** Model's side that knows Tool: the bridge of the call wait, and the receiver of the results of Models calls. */
export const modelToolsRowWith = ({ chatEffort }: Pick<ModelToolsHolder, 'chatEffort'>) =>
  defineRow({
    row: 'model-tools',
    implementation: 'real',
    swap: 'implementation',
    manifest: { provides: [], injects: [dynamisKey], sameProviderGroup: null },
    lifecycle: { kind: 'body', phase: 'composition' },
    async body(ctx) {
      const holder = modelToolsHolder(ctx)
      holder.chatEffort = chatEffort
      const bridge = createCallBridge({
        recoveryOf: async access =>
          ctx.get(toolCommandsKey)?.loadRecovery(access) ??
          fail({ kind: 'unavailable', dependency: OWNER, diagnostic: 'tool commands are absent' }),
        model: () => ctx.get(modelRuntimeKey),
      })
      mountDecisionRoute(ctx, { contract: callWait.adoption, bridge: () => bridge })
      const receiver = createModelsReceiver({
        callOf: callOf(ctx),
        async schedule(tenant, call) {
          if (!tenantCodec.encode(tenant).ok) return undefined
          return ctx.get(toolInstanceHostKey)?.schedule({ tenant, call: call as ToolCallId })
        },
        sessions: () => holder.sessions ?? undefined,
      })
      const asking = createModelsAsking({
        after: ms => monotonicClock.after(ms),
        keptMs: GENERATION_KEPT_MS,
      })
      holder.asking = asking
      ctx.inject([modelRuntimeKey], child => {
        child[modelRuntimeKey].registerResultReceiver(MODELS_CONSUMER, receiver)
        child[modelRuntimeKey].registerResultReceiver(MODELS_ASKER_CONSUMER, asking.receiver)
      })
      ;(ctx.get(dynamisKey) as DynamisService).put([
        modelsPortEntry(ctx, asking),
        decidedViewExemplar,
      ])
      return {
        async stop() {
          holder.asking = null
          asking.close()
          return { kind: 'settled' as const }
        },
      }
    },
  })

export const modelToolsRow = modelToolsRowWith({ chatEffort: null })
