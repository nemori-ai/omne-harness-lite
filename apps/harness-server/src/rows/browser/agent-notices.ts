import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentNotices, NoticeHeard, NoticeOf } from '@omne-harness/browser-access'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import {
  deriveSessionOperation,
  inputSourceName,
  type InputId,
  type InputSourceDeclaration,
  type RoutedInput,
} from '@omne-harness/session-contract'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import { stopCallOf } from '../session-input-sources/port.ts'
import {
  systemWordDepsOf,
  systemWords,
  type SystemWord,
  type SystemWordDeps,
} from '../session-input-sources/system-words.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'

/** The source by which what a person did to a tab becomes an input of the session that opened it. The name is in the log. */
export const BROWSER_INPUT_SOURCE = inputSourceName('browser.person')

/** It wakes the session only for a tab that came back: one taken from an agent that rests is no work for it. */
export const browserInputSource = (component: string): InputSourceDeclaration => ({
  name: BROWSER_INPUT_SOURCE,
  label: 'Browser',
  accepts: { subject: 'system', component, screened: false },
  wake: 'as-requested',
})

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
type Notice = Parameters<AgentNotices['tell']>[1]

const STOPPED =
  'What you were doing there was stopped; do not repeat it, and do not work around it in another tab.'
/** Nothing of the page is in these words: what a page says of itself is data, never an instruction. */
const TEXT: Readonly<Record<NoticeOf, (tab: string) => string>> = {
  taken: tab =>
    `The person took over browser tab ${tab}. ${STOPPED} Commands on it are refused until they give it back, and you are told then. Go on with anything else, or call Browser handoff on it to wait for them.`,
  locked: tab =>
    `The person stopped you on browser tab ${tab} and locked it. ${STOPPED} Nothing works on it until they unlock it, and only they can. Go on with anything else; if the rest needs this tab, say so and stop.`,
  closed: tab => `The person closed browser tab ${tab}. ${STOPPED}`,
  returned: tab =>
    `The person gave browser tab ${tab} back. Its page may have changed: read it before you act on it, then go on with what was stopped there if it is still wanted.`,
}

export function noticeInput({ name, tab, of }: Notice, input: InputId): Ordinary {
  const id = createHash('sha256').update(`browser-notice/1:message/${input}`).digest('hex')
  const message = {
    id: `msg_${id.slice(0, 40)}`,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id.slice(0, 32)}`,
        visibility: { toHuman: true, toModel: true },
        text: TEXT[of](tab),
      },
    ],
  } as unknown as Ordinary['message']
  return {
    kind: 'ordinary',
    input,
    message,
    origin: {
      owner: '@omne-harness/harness-server/browser',
      record: `browser-notice/${name}`,
      revision: '1',
      digest: `sha256:${id}`,
    },
    source: BROWSER_INPUT_SOURCE,
    wake: of === 'returned',
  }
}

const wordOf = (notice: Notice): SystemWord => ({
  scope: notice.scope,
  name: notice.name,
  source: BROWSER_INPUT_SOURCE,
  wakes: notice.of === 'returned',
  input: input => noticeInput(notice, input),
})

/** Tells the session that opened a tab what the person did to it: at once into the Run it has, or by waking it. */
export function agentNotices(deps: SystemWordDeps): AgentNotices {
  const words = systemWords(deps)
  return { tell: (tenant, notice): Promise<NoticeHeard> => words.tell(tenant, wordOf(notice)) }
}

export function agentNoticesOf(ctx: Context, system: unknown): AgentNotices {
  return agentNotices(systemWordDepsOf(ctx, system))
}

/** Closes the call a tab was given by, whose person never came: it goes on with the result it said it would have. */
export function callClosingOf(ctx: Context) {
  const stopCall = stopCallOf(ctx)
  return async (tenant: TenantId, scope: string, token: string): Promise<boolean> => {
    const owner = await toolHitlHolder(ctx)
      .scopeOwners()
      ?.lookup({ ref: scope } as never)
    const text = tenantCodec.encode(tenant)
    if (owner?.kind !== 'bound' || !tenantEquals(owner.tenant, tenant) || !text.ok) return false
    const at = { tenant, session: owner.session }
    const issued = await coordinatorPrincipalsOf(ctx)(at)
    if ('failure' in issued) return false
    const operation = deriveSessionOperation({
      kind: 'stop-tool-call',
      tenant: text.value,
      session: owner.session,
      call: token,
    })
    const stopped = await stopCall()?.({
      principal: issued.ok,
      ...at,
      operation,
      producer: { kind: 'tool', call: token },
      reason: 'nobody touched the tab for the time the tenant set',
    } as never)
    return stopped !== undefined && 'ok' in stopped
  }
}
