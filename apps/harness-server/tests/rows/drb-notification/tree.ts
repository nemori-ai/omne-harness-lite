// What the release-tree tests of DRB's notifications share: sessions that make the DRB tool calls a test plans, and what a session holds from a source.
import { expect } from 'vitest'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  historyOf,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

export type Call = Readonly<{ tool: string; command: string; params: Record<string, unknown> }>
type Message = Readonly<{ role: string; content: unknown; tool_calls?: readonly unknown[] }>
export type Reply = { outcome: string; body: Record<string, unknown> }

export const plan = (...steps: readonly (readonly Call[])[]) => `PLAN ${JSON.stringify(steps)} END`
const textOf = (message: Message): string =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

// The model makes the calls of the step it is at: one step for each of its earlier turns with calls.
export const planned = toolCallsByRequest(body => {
  const { messages } = JSON.parse(body) as { messages: readonly Message[] }
  const at = messages.findLastIndex(
    message => message.role === 'user' && /PLAN /u.test(textOf(message)),
  )
  const found = at < 0 ? null : /PLAN (.*) END/su.exec(textOf(messages[at]!))?.[1]
  if (found === null || found === undefined) return []
  const text =
    typeof messages[at]!.content === 'string' ? found : (JSON.parse(`"${found}"`) as string)
  const steps = JSON.parse(text) as readonly (readonly Call[])[]
  const done = messages
    .slice(at + 1)
    .filter(message => message.role === 'assistant' && (message.tool_calls?.length ?? 0) > 0).length
  return (steps[done] ?? []).map((call, index) => ({
    id: `call_${String(at)}_${String(done)}_${String(index)}`,
    tool: call.tool,
    arguments: JSON.stringify({ command: call.command, intent: 'test call', params: call.params }),
  }))
})

export const drbCall = (command: string, params: Record<string, unknown>): Call => ({
  tool: 'DRB',
  command,
  params,
})

export async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

export const runsOf = (entries: readonly { kind: string }[]) =>
  entries.filter(entry => entry.kind === 'run.terminal').length

/** One step of a session: one input whose run ends; it answers the tool results of that run alone. */
export const stepOf =
  (tree: ReleaseTree, session: string) =>
  async (...calls: readonly Call[]) => {
    const before = await historyOf(tree, session)
    await ok(tree, ['send-input', '--session', session, '--text', plan(calls)])
    const entries = await pollUntil(
      `${String(runsOf(before) + 1)} runs of ${session} end`,
      () => historyOf(tree, session),
      seen => runsOf(seen) > runsOf(before),
    )
    return toolResults(entries).slice(toolResults(before).length).join('\n')
  }

/** A session of the coding definition and its steps. */
export async function sessionOf(tree: ReleaseTree) {
  const created = await ok(tree, ['create-session', '--definition', 'coding'])
  const session = String(created.body['session'])
  return { session, step: stepOf(tree, session) }
}

export const askerOf = (tree: ReleaseTree) => {
  const { tenant, principal } = tree.registrar()
  return { tenant: drbTenantOf(tenant)!, principal }
}

/** What a session's agent holds from DRB, oldest first: the identity, the type and the title. */
export async function heard(
  tree: ReleaseTree,
  session: string,
  sources: readonly string[] = ['drb.drbs'],
) {
  const recipient = { kind: 'agent', ref: session } as const
  const ctx = {
    tenant: tenantIdSchema.parse(askerOf(tree).tenant),
    subject: null,
    actor: { kind: 'agent', recipient },
  } as const
  const page = await tree.scope
    .get(notificationInboxKey)
    ?.list(ctx, { recipient, filter: 'all', after: null, limit: 50 })
  if (page?.kind !== 'done') return page?.kind ?? 'absent'
  return page.value.entries
    .filter(entry => sources.includes(entry.source))
    .map(entry => [entry.identity.eventId, entry.type, entry.title])
}
