import { agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { AgentLoopJournal } from '@omne-harness/agent-contract'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  pollUntil,
  sse,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'

export const BATON = 'OMNE_CONTINUITY_BATON_V1'
export const PADDING = 'memo '.repeat(8_000)
export const MODEL = 'moonshotai/kimi-k2.7-code'
type Call = Readonly<{
  id: string
  tool: string
  command: string
  intent?: string
  params: object
}>

export function reply({ model }: Asked, text: string, call?: Call): GatewayAnswer {
  const serving = { model, provider: 'Moonshot AI' }
  const called = call && {
    index: 0,
    id: call.id,
    type: 'function',
    function: {
      name: call.tool,
      arguments: JSON.stringify({
        command: call.command,
        intent: call.intent,
        params: call.params,
      }),
    },
  }
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: sse([
      { ...serving, choices: [{ delta: { content: text } }] },
      ...(called === undefined
        ? []
        : [{ ...serving, choices: [{ delta: { tool_calls: [called] } }] }]),
      { choices: [{ delta: {}, finish_reason: called === undefined ? 'stop' : 'tool_calls' }] },
    ]),
  }
}

/** The value a request tells of a block, as the last full account of the runtime context has it. */
export function toldBy(asked: Asked | undefined, key: string): unknown {
  const told = new RegExp(`<block key="${key}"[^>]*>\\n(.*)\\n</block>`, 'gu')
  const last = [...(asked?.transcript.matchAll(told) ?? [])].at(-1)?.[1]
  return last === undefined ? undefined : (JSON.parse(last) as { value: unknown }).value
}

export const options = (script: GatewayScript) => ({
  script,
  permission: 'bypass-permissions',
  model: MODEL,
  compactionTriggerPercent: '20',
  unacknowledgedResults: 8,
  extraHistoryKinds: ['message.system_reminder', 'session.handed-off', 'session.opened'],
})
export const FIRST = `Find out why the build is slow. ${PADDING}`

export const count = (entries: readonly Entry[], kind: string): number =>
  entries.filter(entry => entry.kind === kind).length
export const outcomesOf = (entries: readonly Entry[]) =>
  entries.flatMap(({ kind, payload }) =>
    kind === 'run.terminal' ? [(payload['terminal'] as { outcome: string }).outcome] : [],
  )
export const settled = (tree: ReleaseTree, session: string, runs: number) =>
  pollUntil(
    `${String(runs)} Runs to end`,
    () => historyOf(tree, session),
    entries => count(entries, 'run.terminal') === runs && count(entries, 'run.started') === runs,
  )
export const at = (tree: ReleaseTree, session: string) => ({
  tenant: tenantOf(savedTenant(tree.home)),
  session: sessionRef(session),
})

/** What the Agent writes after its Run saved the handoff does not get through, until it is let go. */
export function heldAfterTheBaton(tree: ReleaseTree) {
  const journal: { appendLoop: AgentLoopJournal<unknown>['appendLoop'] } | undefined =
    tree.scope.get(agentLoopJournalKey)
  if (journal === undefined) throw new Error('the release has no loop journal')
  const append = journal.appendLoop.bind(journal)
  const state = { saved: false, letGo: false }
  journal.appendLoop = async input => {
    if (state.saved && !state.letGo)
      return {
        failure: { kind: 'unavailable', owner: 'test', diagnostic: 'held after the baton' },
      }
    const answer = await append(input)
    const saves = input.append.some(
      entry => entry.kind === 'fed' && entry.answer.kind === 'handed-off',
    )
    if (saves && 'ok' in answer) state.saved = true
    return answer
  }
  return {
    saved: () => pollUntil('the Run to save its handoff', async () => state.saved, Boolean),
    letGo: () => void (state.letGo = true),
  }
}
