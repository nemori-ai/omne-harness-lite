import { createHash } from 'node:crypto'
import {
  inputSourceName,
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

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

/** The source by which what came of a call reaches its session once the call that asked for it had answered. */
export const TOOL_OUTCOMES_SOURCE = inputSourceName('tool.outcomes')
const ORIGIN_OWNER = 'harness-server/tool-outcomes-session'

const toolOutcomesSource: InputSourceDeclaration = {
  name: TOOL_OUTCOMES_SOURCE,
  label: '工具调用的结局',
  // Screened: what an outcome refers to is measured and held for the session on its way in.
  accepts: { subject: 'system', component: TOOL_OUTCOMES_COMPONENT, screened: true },
  wake: 'as-requested',
}

function outcomeInput(
  input: InputId,
  text: string,
  { content, wake }: Pick<LateOutcome<unknown>, 'content' | 'wake'>,
): Ordinary {
  const id = createHash('sha256').update(`tool-outcomes-session/1:message/${input}`).digest('hex')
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
      ...content,
    ],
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

/** One input per outcome, the same request recalled. A call of no session, and work that takes no more input, leave nobody to tell. */
export function outcomesIntoSessions(work: Pick<WorkPort, 'send'>): TellLateOutcome<unknown> {
  return async ({ principal, tenant, parent, request, said, ...outcome }) => {
    const session = sessionWorkOf(principal, tenant)?.session
    if (session === undefined) return true
    const sent = await work.send({
      tenant,
      session: session as SessionId,
      source: TOOL_OUTCOMES_SOURCE,
      request,
      about: parent,
      input: (id, opening) =>
        outcomeInput(id, opening === null ? said : `${opening}\n\n${said}`, outcome),
    })
    if (sent.kind === 'refused') return sent.reason === 'archived' || sent.reason === 'frozen'
    return sent.kind === 'arrived'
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
    const tell = outcomesIntoSessions(workPortOf(ctx, ctx.get(TOOL_OUTCOMES_PRINCIPAL_KEY)))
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
