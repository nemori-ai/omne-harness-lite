import { createHash } from 'node:crypto'
import {
  type InputId,
  type InputSourceDeclaration,
  type RoutedInput,
  type SessionId,
  type WorkPort,
} from '@omne-harness/session-contract'
import { sessionInputSourcesKey } from '@omne-harness/session-cordis-contract/cordis'
import type { LateOutcome, TellLateOutcome } from '@omne-harness/tool-host-local'
import { TOOL_OUTCOMES_PRINCIPAL_KEY } from '../../entry/tool-outcomes-principal.ts'
import { defineRow } from '../../row.ts'
import { TOOL_OUTCOMES_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { workPortOf } from '../session-provider/work-port.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import { TOOL_OUTCOMES_SOURCE } from './source.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

const ORIGIN_OWNER = 'harness-server/tool-outcomes-session'

const toolOutcomesSource: InputSourceDeclaration = {
  name: TOOL_OUTCOMES_SOURCE,
  label: '工具调用的结局',
  // Screened: what an outcome refers to is measured and held for the session on its way in, prepared or not.
  accepts: { subject: 'system', component: TOOL_OUTCOMES_COMPONENT, screened: true },
  wake: 'as-requested',
}

function outcomeInput(
  input: InputId,
  text: string,
  { content, wake }: Pick<LateOutcome<unknown>, 'content' | 'wake'>,
  rest: string | null,
): Ordinary {
  const id = createHash('sha256').update(`tool-outcomes-session/1:message/${input}`).digest('hex')
  const words = (name: string, said: string) => ({
    kind: 'text',
    id: `blk_${id.slice(0, 32)}${name}`,
    visibility: { toHuman: true, toModel: true },
    text: said,
  })
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [words('', text), ...content, ...(rest === null ? [] : [words('/rest', rest)])],
  } as unknown as Ordinary['message']
  return {
    kind: 'ordinary',
    input,
    message,
    origin: { owner: ORIGIN_OWNER, record: input, revision: '1', digest: `sha256:${id}` },
    source: TOOL_OUTCOMES_SOURCE,
    wake,
  }
}

type Content = LateOutcome<unknown>['content']

/** What is sent, the next only when the one before was refused as it is: all of it, the words alone, that it ended. */
const formsOf = (content: Content): readonly Content[] =>
  [content, content.filter(block => !('ref' in block)), []].filter(
    (form, nth, all) => nth === 0 || form.length < all[nth - 1]!.length,
  )

/** One input per outcome, the same request recalled. A call of no session, and work that takes no more input, leave nobody to tell. */
export function outcomesIntoSessions(
  work: Pick<WorkPort, 'send'>,
  warn: (message: string) => void = () => {},
): TellLateOutcome<unknown> {
  return async ({ principal, tenant, parent, request, said, content, readBack, wake }) => {
    const session = sessionWorkOf(principal, tenant)?.session
    if (session === undefined) return true
    const rest = `Not all of what it gave could be put into this conversation: ${readBack}`
    const send = (form: Content) =>
      work.send({
        tenant,
        session: session as SessionId,
        source: TOOL_OUTCOMES_SOURCE,
        request,
        about: parent,
        input: (id, opening) =>
          outcomeInput(
            id,
            opening === null ? said : `${opening}\n\n${said}`,
            { content: form, wake },
            form === content ? null : rest,
          ),
      })
    for (const form of formsOf(content)) {
      const sent = await send(form)
      if (sent.kind !== 'refused') return sent.kind === 'arrived'
      if (sent.reason === 'archived' || sent.reason === 'frozen') return true
      warn(`${request} with ${String(form.length)} blocks: ${sent.reason}: ${sent.detail}`)
      if (sent.reason !== 'invalid') break
    }
    // Refused for good: another try changes nothing, and what came of the call is read by its reference.
    return true
  }
}

/** The side of Tool that knows Session for the outcomes of forwarded calls: their input source, and the port that sends one. */
export const toolOutcomesSessionRow = defineRow({
  row: 'tool-outcomes-session',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [TOOL_OUTCOMES_PRINCIPAL_KEY], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx) {
    installRowGrant(ctx, TOOL_OUTCOMES_COMPONENT)
    const holder = toolRuntimeHolder(ctx)
    const logger = ctx.logger('tool-outcomes-session')
    const tell = outcomesIntoSessions(
      workPortOf(ctx, ctx.get(TOOL_OUTCOMES_PRINCIPAL_KEY)),
      message => logger.warn('the session refused an outcome: %s', message),
    )
    ctx.inject([sessionInputSourcesKey], child => {
      child[sessionInputSourcesKey].register(toolOutcomesSource)
    })
    holder.outcomes = tell
    return {
      async stop() {
        if (holder.outcomes === tell) holder.outcomes = null
        return { kind: 'settled' as const }
      },
    }
  },
})
