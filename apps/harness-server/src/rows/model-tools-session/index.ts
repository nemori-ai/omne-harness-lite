import { createHash } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import type { TenantId } from '@omne-harness/legal-identity'
import type { LateWords, ModelResultSessions, SendAnswer } from '@omne-harness/model-tools'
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

const NOT_ALL = 'Not all of what it gave could be put into this conversation:'

type Form = Readonly<{
  text: string
  shown: readonly ContentBlock[]
  rest: string | null
  whole: boolean
}>

/** What is sent, the next only when the one before was refused as it is: all of it, its words alone, that it ended. */
function formsOf({ text, ended, shown }: LateWords & Pick<Form, 'shown'>): readonly Form[] {
  const words = { text, shown: [], whole: true }
  const kept = `${NOT_ALL} the media it made is kept under the references above.`
  const gone = `${NOT_ALL} no command reads it back.`
  return [
    { ...words, shown, rest: null },
    ...(shown.length === 0 ? [] : [{ ...words, rest: kept }]),
    ...(text === ended ? [] : [{ text: ended, shown: [], rest: gone, whole: false }]),
  ]
}

/** The input a result is: a system reminder whose identities come from the input identity; the blocks
 * only the person sees follow its text. */
function resultInput(
  input: InputId,
  opening: string | null,
  { text, shown, rest }: Form,
  wake: boolean,
): Ordinary {
  const id = createHash('sha256').update(`model-tools-session/1:message/${input}`).digest('hex')
  const words = (name: string, said: string) => ({
    kind: 'text',
    id: `blk_${id.slice(0, 32)}${name}`,
    visibility: { toHuman: true, toModel: true },
    text: said,
  })
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [
      words('', opening === null ? text : `${opening}\n\n${text}`),
      ...shown,
      ...(rest === null ? [] : [words('/rest', rest)]),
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

/** The work of sessions as Models sends into it: one input per result, the same request recalled. */
export function modelResultSessions(
  work: Pick<WorkPort, 'send'>,
  warn: (message: string) => void = () => {},
): ModelResultSessions {
  return {
    async send(tenant: TenantId, { session, call, request, wake, ...result }): Promise<SendAnswer> {
      const refusals: string[] = []
      const concluded = (answer: SendAnswer): SendAnswer => {
        if (refusals.length > 0) warn(`${request}: ${[...new Set(refusals)].join('; ')}`)
        return answer
      }
      for (const form of formsOf(result)) {
        const sent = await work.send({
          tenant,
          session: session as SessionId,
          source: MODEL_RESULTS_SOURCE,
          request,
          about: call,
          input: (id, opening) => resultInput(id, opening, form, wake),
        })
        if (sent.kind === 'arrived') return concluded(form.whole ? 'sent' : { refused: 'content' })
        if (sent.kind !== 'refused') return 'unknown'
        if (sent.reason !== 'invalid')
          return { refused: sent.reason === 'denied' ? 'no-such-session' : 'archived' }
        refusals.push(sent.detail)
      }
      return concluded({ refused: 'content' })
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
      message => logger.warn('the session refused a result as it was: %s', message),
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
