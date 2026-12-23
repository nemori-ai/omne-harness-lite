import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentNotices, NoticeHeard, NoticeOf } from '@omne-harness/browser-access'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import {
  deriveSessionOperation,
  inputSourceName,
  sourceRequestIdentities,
  type InputId,
  type InputSourceDeclaration,
  type RoutedInput,
  type SessionFailure,
  type SessionId,
} from '@omne-harness/session-contract'
import type { SessionScopeOwnershipSource } from '../../entry/session-scope-source.ts'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import { interruptOf, sessionsPortDeps, stopCallOf } from '../session-input-sources/port.ts'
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

type Answer = Readonly<{ ok: unknown }> | Readonly<{ failure: SessionFailure }>
type Where = Readonly<{ tenant: TenantId; session: SessionId }>
export type AgentNoticesDeps = Readonly<{
  owners: () => SessionScopeOwnershipSource | undefined
  /** The Run a session has now; null for none, undefined while it cannot be read. */
  running: (at: Where) => Promise<string | null | undefined>
  accept: (
    input: Where & Readonly<{ operation: string; value: Ordinary }>,
  ) => Promise<Answer> | undefined
  interrupt: (
    input: Where & Readonly<{ operation: string; run: string; urgent: Ordinary }>,
  ) => Promise<Answer> | undefined
}>

const inserted = (answer: Answer): boolean =>
  'ok' in answer && (answer.ok as { progress?: unknown } | null)?.progress !== null

/** Tells the session that opened a tab what the person did to it: at once into the Run it has, or by waking it. */
export function agentNotices(deps: AgentNoticesDeps): AgentNotices {
  async function sessionOf(tenant: TenantId, scope: string): Promise<SessionId | undefined> {
    const owner = await deps.owners()?.lookup({ ref: scope } as never)
    return owner?.kind === 'bound' && tenantEquals(owner.tenant, tenant) ? owner.session : undefined
  }
  async function tell(tenant: TenantId, notice: Notice): Promise<NoticeHeard> {
    const session = await sessionOf(tenant, notice.scope)
    if (session === undefined) return 'not-told'
    const at = { tenant, session }
    const ids = sourceRequestIdentities({
      ...at,
      source: BROWSER_INPUT_SOURCE,
      request: notice.name,
    })
    const input = noticeInput(notice, ids.input)
    if (notice.of === 'returned') {
      const accepted = await deps.accept({ ...at, operation: ids.accept, value: input })
      return accepted !== undefined && 'ok' in accepted ? 'woken' : 'not-told'
    }
    const run = await deps.running(at)
    if (run === undefined) return 'not-told'
    if (run === null) return 'idle'
    const answer = await deps.interrupt({ ...at, operation: ids.accept, run, urgent: input })
    if (answer === undefined) return 'not-told'
    if ('failure' in answer) return answer.failure.kind === 'terminal' ? 'idle' : 'not-told'
    return inserted(answer) ? 'interrupted' : 'idle'
  }
  return { tell: (tenant, notice) => tell(tenant, notice).catch(() => 'not-told' as const) }
}

/** The Run a session has, read from its work the way its coordinator reads it. */
function runOf(ctx: Context): AgentNoticesDeps['running'] {
  const readWork = sessionWorkReaderOf(ctx)
  return async at => {
    const issued = await coordinatorPrincipalsOf(ctx)(at)
    if ('failure' in issued) return undefined
    const work = await readWork({ principal: issued.ok, ...at })
    if (work === undefined || 'failure' in work) return undefined
    return work.ok.run.kind === 'active' ? work.ok.run.run : null
  }
}

export function agentNoticesOf(ctx: Context, system: unknown): AgentNotices {
  const accept = sessionsPortDeps(ctx).accept
  const interrupt = interruptOf(ctx)
  return agentNotices({
    owners: () => toolHitlHolder(ctx).scopeOwners(),
    running: runOf(ctx),
    accept: input => accept()?.({ principal: system, ...input } as never),
    interrupt: input =>
      interrupt()?.({ principal: system, ...input, decision: input.urgent.origin } as never),
  })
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
