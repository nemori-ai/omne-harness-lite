// @module-tag slow
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { AgentLoopJournal } from '@omne-harness/agent-contract'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayAnswer, GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  sse,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)
const TITLE = '查清构建为什么慢'
const TODOS = ['量一次完整构建', '找出最慢的三步']
const LISTED = 'both are still to do'
const MODEL = 'moonshotai/kimi-k2.7-code'
const SAID = 'PERSON-WORDS one more thing about the old page'

type Call = Readonly<{ id: string; tool: string; command: string; params: object }>

function reply({ model }: Asked, text: string, call?: Call): GatewayAnswer {
  const serving = { model, provider: 'Moonshot AI' }
  const called = call && {
    index: 0,
    id: call.id,
    type: 'function',
    function: {
      name: call.tool,
      arguments: JSON.stringify({ command: call.command, params: call.params }),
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

/** The agent notes two to-dos and fills its context until its session hands off; what goes on lists the to-dos and stops. */
function agentScript() {
  const before: Asked[] = []
  const after: Asked[] = []
  const script: GatewayScript = ({ asked }) => {
    if (asked.mentions(BATON)) {
      after.push(asked)
      const list = { id: 'list', tool: 'TodoItems', command: 'list', params: {} }
      return after.length === 1 ? reply(asked, 'What is left?', list) : reply(asked, LISTED)
    }
    before.push(asked)
    const at = String(before.length)
    if (before.length > 90) throw new Error('the long conversation did not hand off')
    const text = TODOS[before.length - 1]
    if (text !== undefined)
      return reply(asked, 'Noted.', {
        id: `add_${at}`,
        tool: 'TodoItems',
        command: 'add',
        params: { text },
      })
    const step = { id: `step_${at}`, tool: 'Ask', command: 'unknown-command', params: {} }
    return reply(asked, `STEP ${at}: ${PADDING}`, step)
  }
  return { before, after, script }
}
const toolsOf = ({ tools }: Asked) => tools.map(({ name }) => name).toSorted()
const answerIn = (asked: Asked | undefined) => asked?.by('tool').at(-1)?.text
const options = (script: GatewayScript) => ({
  script,
  permission: 'bypass-permissions',
  model: MODEL,
  compactionTriggerPercent: '20',
  unacknowledgedResults: 8,
  extraHistoryKinds: ['message.system_reminder', 'session.handed-off', 'session.opened'],
})
const FIRST = `Find out why the build is slow. ${PADDING}`

const count = (entries: readonly Entry[], kind: string): number =>
  entries.filter(entry => entry.kind === kind).length
const outcomesOf = (entries: readonly Entry[]) =>
  entries.flatMap(({ kind, payload }) =>
    kind === 'run.terminal' ? [(payload['terminal'] as { outcome: string }).outcome] : [],
  )
const settled = (tree: ReleaseTree, session: string, runs: number) =>
  pollUntil(
    `${String(runs)} Runs to end`,
    () => historyOf(tree, session),
    entries => count(entries, 'run.terminal') === runs && count(entries, 'run.started') === runs,
  )
const at = (tree: ReleaseTree, session: string) => ({
  tenant: tenantOf(savedTenant(tree.home)),
  session: sessionRef(session),
})

/** What the Agent writes after its Run saved the handoff does not get through, until it is let go. */
function heldAfterTheBaton(tree: ReleaseTree) {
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

it(
  'a conversation that hands off once is one conversation: one row under its name, one history and one observation, and it goes on by itself (C5)',
  { timeout: 480_000 },
  async () => {
    const { before, after, script } = agentScript()
    await onReleaseTree(options(script), async tree => {
      const { session: client } = tree.clients
      const session = await tree.startSession(FIRST)
      const where = at(tree, session)
      const watching = { stop: new AbortController(), open: true, frames: [] as unknown[] }
      const watched = (async () => {
        const { signal } = watching.stop
        for await (const frame of client.observe['observe-session'](where, { signal }))
          watching.frames.push(frame)
      })().finally(() => (watching.open = false))
      const named = await client['rename-session']({ ...where, controlId: 'name', title: TITLE })
      expect(named).toMatchObject({ outcome: 'succeeded' })
      const pinned = await client['pin-session']({ ...where, controlId: 'pin', pinned: true })
      expect(pinned).toMatchObject({ outcome: 'succeeded' })

      const entries = await settled(tree, session, 2)
      expect(outcomesOf(entries)).toEqual(['handed-off', 'completed'])
      const opened = entries.findIndex(({ kind }) => kind === 'session.opened')
      expect(count(entries, 'session.opened')).toBe(1)
      expect(entries[opened]?.payload).toMatchObject({ ordinal: 2 })
      expect(entries[opened - 1]?.kind).toBe('run.terminal')
      expect(JSON.stringify(entries[opened + 1]?.payload)).toContain(BATON)
      const ids = entries.map(({ entryId }) => Number(entryId))
      expect(ids).toEqual(ids.toSorted((left, right) => left - right))
      expect(count(entries, 'message.user')).toBe(1)

      const [begins, listed] = after
      expect(begins?.mentions('adopted after its tool declarations')).toBe(false)
      expect(begins?.mentions('{"calls":[]}')).toBe(true)
      expect(begins && toolsOf(begins)).toEqual(before[0] && toolsOf(before[0]))
      for (const text of TODOS) expect(answerIn(listed)).toContain(text)

      const list = await client['list-sessions']({ tenant: where.tenant, cursor: null })
      expect(list.outcome === 'succeeded' && list.body.sessions).toEqual([
        expect.objectContaining({ session, title: TITLE, pinned: true }),
      ])
      await pollUntil(
        'the observation to show the last answer',
        async () => watching.frames.some(frame => JSON.stringify(frame).includes(LISTED)),
        Boolean,
      )
      expect(watching.open).toBe(true)
      watching.stop.abort()
      await watched

      const sent = await tree.cli(['send-input', '--session', session, '--text', SAID])
      expect(sent.status, sent.stderr).toBe(0)
      expect(outcomesOf(await settled(tree, session, 3))).toEqual([
        'handed-off',
        'completed',
        'completed',
      ])
      expect(after.at(-1)?.mentions(SAID)).toBe(true)
    })
  },
)

it(
  'a stop while the Run that handed off is closing stops the work: the next session is there and begins when the person speaks',
  { timeout: 480_000 },
  async () => {
    const { after, script } = agentScript()
    await onReleaseTree(options(script), async tree => {
      const held = heldAfterTheBaton(tree)
      const session = await tree.startSession(FIRST)
      await held.saved()
      const work = await tree.work(session)
      if (!('ok' in work) || work.ok.run.kind !== 'active') throw new Error('no Run is closing')
      const stopped = await tree.clients.session['cancel-run']({
        ...at(tree, session),
        controlId: 'stop',
        run: work.ok.run.run,
        urgency: 'graceful',
      })
      expect(stopped).toMatchObject({ outcome: 'succeeded' })
      held.letGo()
      const entries = await settled(tree, session, 1)
      expect(outcomesOf(entries)).toEqual(['cancelled'])
      expect(count(entries, 'session.opened')).toBe(1)
      expect(after).toEqual([])

      const sent = await tree.cli(['send-input', '--session', session, '--text', SAID])
      expect(sent.status, sent.stderr).toBe(0)
      expect(outcomesOf(await settled(tree, session, 2))).toEqual(['cancelled', 'completed'])
      expect(after[0]?.mentions(SAID)).toBe(true)
    })
  },
)

it(
  'a process that is gone after the baton was written leaves a Run the next process closes: the next session opens and goes on',
  { timeout: 600_000 },
  async () => {
    const { before, after, script } = agentScript()
    let session = ''
    let asked = 0
    await onReleaseTreeRuns(options(script), [
      async tree => {
        const held = heldAfterTheBaton(tree)
        session = await tree.startSession(FIRST)
        await held.saved()
        const entries = await historyOf(tree, session)
        expect(count(entries, 'session.handed-off')).toBe(1)
        expect(count(entries, 'run.terminal')).toBe(0)
        asked = before.length
      },
      async tree => {
        const entries = await settled(tree, session, 2)
        expect(outcomesOf(entries)).toEqual(['handed-off', 'completed'])
        expect(count(entries, 'session.handed-off')).toBe(1)
        expect(count(entries, 'session.opened')).toBe(1)
        expect(before).toHaveLength(asked)
        for (const text of TODOS) expect(answerIn(after[1])).toContain(text)
      },
    ])
  },
)

/** A definition of the tenant with the tools of the official ones. */
async function publishRunner(tree: ReleaseTree, type: 'master' | 'non-master'): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'handed-on-')))
  const inherit = '{ from: official, categories: [tool, skill], resident: true }'
  const head = `name: runner\ntype: ${type}\nsummary: Runs long.\ndefaultModel: { name: ${MODEL} }\ninherit: ${inherit}`
  writeFileSync(join(dir, 'AGENT.md'), `---\n${head}\n---\nWork.\n`)
  const published = await tree.cli(['asset', 'create', 'AgentDefinition:runner', '--dir', dir])
  expect(published.status, published.stderr + published.stdout).toBe(0)
}

it(
  'the system carries on a conversation whose definition a person can no longer start with: the next session is made of the same one (C7)',
  { timeout: 480_000 },
  async () => {
    const { after, script } = agentScript()
    await onReleaseTree(options(script), async tree => {
      const { session: client } = tree.clients
      const begin = (id: string) =>
        client['create-session']({ createCallId: id, definition: 'runner', purpose: '' })
      const first = await tree.cli(['create-session', '--definition', 'coding'])
      expect(first.status, first.stderr + first.stdout).toBe(0)
      await publishRunner(tree, 'master')
      const begun = await begin('while-master')
      if (begun.outcome !== 'succeeded') throw new Error(JSON.stringify(begun))
      const session = String(begun.body.session)
      await publishRunner(tree, 'non-master')
      expect(await begin('no-longer')).toMatchObject({
        outcome: 'invalid',
        body: { definition: { reason: 'not-master' } },
      })

      const sent = await tree.cli(['send-input', '--session', session, '--text', FIRST])
      expect(sent.status, sent.stderr).toBe(0)
      const entries = await settled(tree, session, 2)
      expect(outcomesOf(entries)).toEqual(['handed-off', 'completed'])
      expect(count(entries, 'session.opened')).toBe(1)
      expect(answerIn(after[1])).toContain(TODOS[0])
      const list = await client['list-sessions']({
        tenant: at(tree, session).tenant,
        cursor: null,
      })
      expect(list.outcome === 'succeeded' && list.body.sessions).toContainEqual(
        expect.objectContaining({ session, definition: 'runner' }),
      )
    })
  },
)
