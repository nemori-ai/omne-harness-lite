// @module-tag slow
// Starts the release tree: a session that chose a published loop is driven by the new engine through a batch of two actions, an urgent input, a reload and a program's own action that asks a person.
import type { LoopData } from '@omne-harness/agent-contract'
import { reactLoop, straightLoop } from '@omne-harness/agent-contract/testing'
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  cliOk,
  direct,
  extensions,
  files,
  plan,
  plannedModel,
  planner,
  type PlannedCall,
} from '../../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  textsOf,
  toolResults,
  unsettledExecutions,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { ONCE, answerCard } from '../authorization/release-flow-support.ts'
import { reload } from '../../self-extension/noter.ts'

type Loop = Readonly<{ name: string; summary: string; graph: LoopData }>

// Takes the input once, then acts what the model proposes until it only talks.
const TALK: Loop = {
  name: 'talk',
  summary: 'Asks the model and acts what it proposes until it only talks.',
  graph: reactLoop(),
}

// Acts the one batch, then takes the input that came meanwhile before it asks the model again.
const HEEDS: Loop = {
  name: 'heeds',
  summary: 'Acts one batch, then takes what came meanwhile and asks again.',
  graph: straightLoop(['take', 'model', 'act', 'take', 'model']),
}

const walker = (mark: string) => `---
name: walker
type: master
summary: Works on what it is told.
references:
  - { category: tool, name: Files, resident: true }
  - { category: tool, name: Shell, resident: true }
---
You work on what you are told. ${mark}
`
const WALKER_DIR = 'agents/walker'
const publishWalker = (id: string) =>
  extensions('publish', { id, category: 'AgentDefinition', name: 'walker', dir: WALKER_DIR })

const shell = (intent: string, script: string): PlannedCall =>
  direct('Shell', { command: 'execute', intent, params: { script } })

/** A Shell call that marks that it runs, then waits for the test to write `go`. */
const waitFor = (project: string) =>
  shell(
    'wait until the test lets the call end',
    `echo go >> ${join(project, 'runs.txt')}; while [ ! -f ${join(project, 'go')} ]; do sleep 0.2; done; cat ${join(project, 'go')}`,
  )

const callIds = (entry: Entry | undefined): string[] =>
  [...JSON.stringify(entry?.payload).matchAll(/"callId":"([^"]+)"/gu)].map(found => found[1]!)

type Walk = Readonly<{ session: string; helper: string; ask: ReturnType<typeof planner> }>

/** A session that chose the loop. A helper session on the default loop publishes it, and the agent definition when one is given. */
async function loopSession(
  tree: ReleaseTree,
  project: string,
  loop: Loop,
  agent?: string,
): Promise<Walk> {
  const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project])).body
  const at = ['--workspace', String(workspace), '--instance', String(instance)]
  const created = await cliOk(tree, [
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
    ...at,
  ])
  const helper = String(created.body['session'])
  const write = (path: string, text: string) =>
    files('write', { path, text, mode: 'create', parents: true })
  const dir = `loops/${loop.name}`
  const steps: (readonly PlannedCall[])[] = [
    [write(`${dir}/LOOP.md`, `---\nname: ${loop.name}\nsummary: ${loop.summary}\n---\n`)],
    [write(`${dir}/loop.json`, JSON.stringify(loop.graph))],
    [
      extensions('publish', {
        id: `op-${loop.name}`,
        category: 'LoopDefinition',
        name: loop.name,
        dir,
      }),
    ],
  ]
  if (agent !== undefined)
    steps.push([write(`${WALKER_DIR}/AGENT.md`, agent)], [publishWalker('op-walker-1')])
  const ask = planner(tree)
  expect(await ask(helper, ...steps)).toContain('done OmneExtensions publish')
  const session =
    agent === undefined
      ? helper
      : String(
          (await cliOk(tree, ['create-session', '--definition', 'walker', ...at])).body['session'],
        )
  const selected = await tree.clients.session['select-loop']({
    tenant: tenantOf(savedTenant(tree.home)),
    session,
    controlId: `c-${loop.name}`,
    loop: loop.name,
  })
  expect(selected).toMatchObject({ outcome: 'succeeded' })
  return { session, helper, ask }
}

const runsEnded = (tree: ReleaseTree, session: string, count: number) =>
  pollUntil(
    `run ${String(count)} to end`,
    () => historyOf(tree, session),
    seen => seen.filter(entry => entry.kind === 'run.terminal').length >= count,
  )

const lastEnd = (entries: readonly Entry[]) =>
  JSON.stringify(entries.filter(entry => entry.kind === 'run.terminal').at(-1)?.payload)

const project = () => realpathSync(mkdtempSync(join(tmpdir(), 'loop-walk-')))

/** A run that ended may still be closing its record: the tree stops once every execution has settled. */
const settled = (tree: ReleaseTree) =>
  pollUntil(
    'every execution to settle',
    () => unsettledExecutions(tree.storageRoot),
    n => n === 0,
  )

describe('the new engine on the release tree, as a person walks it', () => {
  it(
    'a reply with two calls: both are acted in one batch, and their results enter history in the order of the calls',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const dir = project()
      const exitCode = await onReleaseTree(
        { script: plannedModel, permission: 'bypass-permissions' },
        async tree => {
          const { session } = await loopSession(tree, dir, TALK)
          await cliOk(tree, [
            'send-input',
            '--session',
            session,
            '--text',
            plan(
              [shell('say first', 'echo first-done'), shell('say second', 'echo second-done')],
              [],
            ),
          ])
          const entries = await runsEnded(tree, session, 2)
          expect(lastEnd(entries)).toContain('"completed"')
          const messages = entries.filter(entry => entry.kind.startsWith('message.'))
          const asked = messages.findLastIndex(
            entry => entry.kind === 'message.assistant' && callIds(entry).length === 2,
          )
          expect(asked).toBeGreaterThan(-1)
          const proposed = callIds(messages[asked])
          const results = messages.slice(asked + 1).filter(entry => entry.kind === 'message.tool')
          expect(results.flatMap(callIds)).toEqual(proposed)
          expect(toolResults(results).join('\n')).toMatch(/first-done[\s\S]*second-done/u)
          await settled(tree)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'an urgent input while a call is waited on: the call goes on in the background, and the next step takes the input',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const dir = project()
      const exitCode = await onReleaseTree(
        { script: plannedModel, permission: 'bypass-permissions' },
        async tree => {
          const { session } = await loopSession(tree, dir, HEEDS)
          await cliOk(tree, [
            'send-input',
            '--session',
            session,
            '--text',
            plan([waitFor(dir)], []),
          ])
          await pollUntil('the call to run', async () => existsSync(join(dir, 'runs.txt')), Boolean)
          await cliOk(tree, [
            'interrupt-input',
            '--session',
            session,
            '--text',
            'URGENT read this first',
          ])
          const entries = await runsEnded(tree, session, 2)
          expect(existsSync(join(dir, 'go'))).toBe(false)
          expect(lastEnd(entries)).toContain('"completed"')
          const messages = entries.filter(entry => entry.kind.startsWith('message.'))
          const urgent = messages.findIndex(entry =>
            textsOf(entry.payload).join().includes('URGENT'),
          )
          expect(messages[urgent]?.kind).toBe('message.user')
          const replied = messages.findLastIndex(entry => entry.kind === 'message.assistant')
          expect(replied).toBeGreaterThan(urgent)
          writeFileSync(join(dir, 'go'), 'RELEASED')
          await settled(tree)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a reload while a call is waited on: the run is handed over, goes on to its end, and the call ran once',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const dir = project()
      const exitCode = await onReleaseTree(
        {
          script: plannedModel,
          permission: 'bypass-permissions',
          // Longer than this test may take: a call that moved to the background leaves no run to hand over.
          toolSettings: { Shell: { backgroundAfterMs: 600_000 } },
          extraHistoryKinds: ['run.attempt-started'],
        },
        async tree => {
          const { session, helper, ask } = await loopSession(tree, dir, TALK, walker('MARK-ONE'))
          await cliOk(tree, [
            'send-input',
            '--session',
            session,
            '--text',
            plan([waitFor(dir)], []),
          ])
          await pollUntil('the call to run', async () => existsSync(join(dir, 'runs.txt')), Boolean)
          const replaced = files('write', {
            path: `${WALKER_DIR}/AGENT.md`,
            text: walker('MARK-TWO'),
            mode: 'replace',
          })
          expect(await ask(helper, [replaced], [publishWalker('op-walker-2')])).toContain(
            'done OmneExtensions publish',
          )
          const reloaded = await reload(tree, session, 'reload-walk')
          expect(reloaded.status, reloaded.stderr).toBe(0)
          expect(JSON.parse(reloaded.stdout)).toMatchObject({
            outcome: 'succeeded',
            body: { kind: 'handed-over' },
          })
          writeFileSync(join(dir, 'go'), 'RELEASED')
          const entries = await runsEnded(tree, session, 1)
          expect(lastEnd(entries)).toContain('"completed"')
          const reasons = entries
            .filter(entry => entry.kind === 'run.attempt-started')
            .map(entry => (entry.payload as { reason?: string }).reason)
          expect(reasons.filter(reason => reason === 'reload')).toHaveLength(1)
          expect(toolResults(entries).join('\n')).toContain('RELEASED')
          expect(readFileSync(join(dir, 'runs.txt'), 'utf8').trim().split('\n')).toEqual(['go'])
          await settled(tree)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    "a program's own action under a Code call asks a person: the card waits, and once allowed the program goes on",
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const dir = project()
      const exitCode = await onReleaseTree(
        { script: plannedModel, permission: 'bypass-permissions', extraHistoryKinds: [ONCE] },
        async tree => {
          const { session } = await loopSession(tree, dir, TALK)
          const mode = (await cliOk(tree, ['read-permission-mode', '--session', session])).body
          await cliOk(tree, [
            'change-permission-mode',
            '--session',
            session,
            '--mode',
            'auto_permission',
            '--expected-revision',
            String(mode['revision']),
          ])
          const code = [
            'const ran = await Shell.execute({ script: "echo nested-done", outside: "host" })',
            'return ran.stdout.trim()',
          ].join('\n')
          await cliOk(tree, [
            'send-input',
            '--session',
            session,
            '--text',
            plan([direct('Code', { command: 'execute', intent: 'test call', code })], []),
          ])
          const seen = await pollUntil(
            'a card, or the end of the run',
            async () => ({
              cards: await tree.cards({ sessionRef: session, states: ['pending'] }),
              entries: await historyOf(tree, session),
            }),
            now =>
              now.cards.length > 0 ||
              now.entries.filter(entry => entry.kind === 'run.terminal').length >= 2,
          )
          expect(seen.cards, toolResults(seen.entries).join('\n')).toHaveLength(1)
          const { card } = seen.cards[0]!
          expect(card.question).toMatchObject({
            kind: 'release',
            target: { tool: 'Shell', command: 'execute' },
            origin: { program: true },
          })
          await answerCard(tree, card, ['--option', 'allow-once'], 'reply-nested')
          const entries = await runsEnded(tree, session, 2)
          expect(lastEnd(entries)).toContain('"completed"')
          expect(toolResults(entries).join('\n')).toContain('nested-done')
          const granted = entries.filter(entry => entry.kind === ONCE)
          expect(granted).toHaveLength(1)
          const payload = granted[0]?.payload as {
            expression: { scope: { consumer: { owner: string; position: string } } }
          }
          const { expression } = payload
          expect(expression.scope.consumer.owner).toBe('@omne-harness/agent')
          expect(expression.scope.consumer.position).toMatch(/\/nested\/1$/u)
          expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
          await settled(tree)
        },
      )
      expect(exitCode).toBe(0)
    },
  )
})
