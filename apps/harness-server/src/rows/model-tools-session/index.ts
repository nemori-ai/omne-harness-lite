import { createHash } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ModelResultSessions, SendAnswer } from '@omne-harness/model-tools'
import {
  type InputId,
  type InputSourceDeclaration,
  type RoutedInput,
  type SessionId,
  type WorkPort,
} from '@omne-harness/session-contract'
import { sessionInputSourcesKey } from '@omne-harness/session-cordis-contract/cordis'
import { MODEL_TOOLS_PRINCIPAL_KEY } from '../../entry/model-tools-principal.ts'
import { defineRow } from '../../row.ts'
import { MODEL_TOOLS_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { modelToolsHolder } from '../model-tools/holder.ts'
import { workPortOf } from '../session-provider/work-port.ts'
import { MODEL_RESULTS_SOURCE } from './source.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

const ORIGIN_OWNER = 'harness-server/model-tools-session'

export const modelResultsSource = (component: string): InputSourceDeclaration => ({
  name: MODEL_RESULTS_SOURCE,
  label: '模型调用的结果',
  // Screened: what a generation made is measured and held for the session on its way in, prepared or not.
  accepts: { subject: 'system', component, screened: true },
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

/** The work of sessions as Models sends into it: one input per result, the same request recalled. One refused for
 * what it shows comes with its words alone, which name what was made. */
export function modelResultSessions(
  work: Pick<WorkPort, 'send'>,
  warn: (message: string) => void = () => {},
): ModelResultSessions {
  return {
    async send(
      tenant: TenantId,
      { session, call, request, text, shown, wake },
    ): Promise<SendAnswer> {
      const send = (blocks: readonly ContentBlock[]) =>
        work.send({
          tenant,
          session: session as SessionId,
          source: MODEL_RESULTS_SOURCE,
          request,
          about: call,
          input: (id, opening) =>
            resultInput(id, opening === null ? text : `${opening}\n\n${text}`, blocks, wake),
        })
      let sent = await send(shown)
      if (sent.kind === 'refused' && sent.reason === 'invalid' && shown.length > 0) {
        warn(`${request} with ${String(shown.length)} media: ${sent.detail}`)
        sent = await send([])
      }
      if (sent.kind === 'arrived') return 'sent'
      if (sent.kind !== 'refused' || sent.reason === 'invalid') return 'unknown'
      return { refused: sent.reason === 'denied' ? 'no-such-session' : 'archived' }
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
    const logger = ctx.logger('model-tools-session')
    const sessions = modelResultSessions(
      workPortOf(ctx, ctx.get(MODEL_TOOLS_PRINCIPAL_KEY)),
      message => logger.warn('the session refused a result: %s', message),
    )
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
