import type { Context } from '@deepseek-ai/cordis'
import { createHash } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ModelResultSessions, SendAnswer } from '@omne-harness/model-tools'
import {
  inputSourceName,
  sourceRequestIdentities,
  type InputId,
  type InputSourceDeclaration,
  type RoutedInput,
  type SessionId,
} from '@omne-harness/session-contract'
import {
  sessionInputSourcesKey,
  sessionKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { MODEL_TOOLS_PRINCIPAL_KEY } from '../../entry/model-tools-principal.ts'
import { defineRow } from '../../row.ts'
import { MODEL_TOOLS_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { modelToolsHolder } from '../model-tools/index.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

/** The source by which the result of a Models call that no call waits for any more reaches its session. */
export const MODEL_RESULTS_SOURCE = inputSourceName('model.results')
const ORIGIN_OWNER = 'harness-server/model-tools-session'

export const modelResultsSource = (component: string): InputSourceDeclaration => ({
  name: MODEL_RESULTS_SOURCE,
  label: '模型调用的结果',
  accepts: { subject: 'system', component, screened: false },
  wake: 'as-requested',
})

/** The input a result is: a system reminder whose identities come from the input identity; the blocks
 * only the person sees follow its text. */
function resultInput(
  input: InputId,
  text: string,
  shown: readonly ContentBlock[],
  wake: boolean,
): Ordinary {
  const id = createHash('sha256').update(`model-tools-session/1:message/${input}`).digest('hex')
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id.slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text,
      },
      ...shown,
    ],
  } as unknown as Ordinary['message']
  return {
    kind: 'ordinary',
    input,
    message,
    origin: { owner: ORIGIN_OWNER, record: input, revision: '1', digest: `sha256:${id}` },
    source: MODEL_RESULTS_SOURCE,
    wake,
  }
}

/** Session's intake as the system principal of Models: one input per result, the same request recalled. */
function sessionsOf(ctx: Context, system: unknown): ModelResultSessions {
  const scope = ctx.intercept(sessionKey, { caller: 'intake' })
  return {
    async send(tenant: TenantId, { session, request, text, shown, wake }): Promise<SendAnswer> {
      const service = scope.get(sessionKey, false) as SessionService | undefined
      if (service === undefined) return 'unknown'
      const to = session as SessionId
      const ids = sourceRequestIdentities({
        tenant,
        source: MODEL_RESULTS_SOURCE,
        request,
        session: to,
      })
      try {
        const accepted = await service.work.accept({
          principal: system,
          tenant,
          session: to,
          operation: ids.accept,
          value: resultInput(ids.input, text, shown, wake),
        })
        if ('ok' in accepted) return 'sent'
        const { kind } = accepted.failure
        if (kind === 'archived' || kind === 'frozen') return { refused: 'archived' }
        return kind === 'denied' || kind === 'not-found'
          ? { refused: 'no-such-session' }
          : 'unknown'
      } catch {
        return 'unknown'
      }
    },
  }
}

/** The side of Models that knows Session: the input source of late results, and the port that sends one. */
export const modelToolsSessionRow = defineRow({
  row: 'model-tools-session',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [MODEL_TOOLS_PRINCIPAL_KEY], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx) {
    installRowGrant(ctx, MODEL_TOOLS_COMPONENT)
    const holder = modelToolsHolder(ctx)
    const sessions = sessionsOf(ctx, ctx.get(MODEL_TOOLS_PRINCIPAL_KEY) as unknown)
    ctx.inject([sessionInputSourcesKey], child => {
      child[sessionInputSourcesKey].register(modelResultsSource(MODEL_TOOLS_COMPONENT))
    })
    holder.sessions = sessions
    return {
      async stop() {
        if (holder.sessions === sessions) holder.sessions = null
        return { kind: 'settled' as const }
      },
    }
  },
})
