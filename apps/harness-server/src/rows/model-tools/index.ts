import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { ReasoningEffort } from '@omne-harness/model-contract'
import { modelRuntimeKey } from '@omne-harness/model-cordis-contract/cordis'
import {
  MODELS_CONSUMER,
  callWait,
  createCallBridge,
  createModelsReceiver,
  type CallWaits,
  type ModelResultSessions,
} from '@omne-harness/model-tools'
import { fail } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import type { ToolCallId } from '@omne-harness/tool-contract'
import { toolCommandsKey, toolInstanceHostKey } from '@omne-harness/tool-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { mountDecisionRoute } from '../tool-runtime/decision-routes.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'

const OWNER = 'harness-server/model-tools'
const UNAVAILABLE: CallWaits = { kind: 'unavailable' }

/** Where the rows that send a result into a session put their port; absent until one does. */
export type ModelToolsHolder = {
  sessions: ModelResultSessions | null
  /** The effort a chat of Models asks its model for; null leaves it to the model's own default. */
  chatEffort: ReasoningEffort | null
}
const holders = new WeakMap<object, ModelToolsHolder>()
export function modelToolsHolder(ctx: Context): ModelToolsHolder {
  const root = ctx.root as object
  const found = holders.get(root)
  if (found !== undefined) return found
  const made: ModelToolsHolder = { sessions: null, chatEffort: null }
  holders.set(root, made)
  return made
}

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
      ctx.inject([modelRuntimeKey], child => {
        child[modelRuntimeKey].registerResultReceiver(MODELS_CONSUMER, receiver)
      })
      return {
        async stop() {
          return { kind: 'settled' as const }
        },
      }
    },
  })

export const modelToolsRow = modelToolsRowWith({ chatEffort: null })
