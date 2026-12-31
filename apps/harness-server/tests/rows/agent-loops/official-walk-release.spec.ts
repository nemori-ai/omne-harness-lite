// @module-tag slow
// Starts the release tree: a session that chose no loop is driven by the official loop `default` through a card, a batch of two actions, an urgent input, a reload and a program's own action that asks a person.
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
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
  EVERY_TOOL,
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

const shell = (intent: string, script: string): PlannedCall =>
  direct('Shell', { command: 'execute', intent, params: { script } })

const onHost = (intent: string, script: string): PlannedCall =>
  direct('Shell', { command: 'execute', intent, params: { script, outside: 'host' } })

/** A Shell call that marks that it runs, then waits for the test to write `go`. */
const waitFor = (project: string) =>
  shell(
    'wait until the test lets the call end',
    `echo go >> ${join(project, 'runs.txt')}; while [ ! -f ${join(project, 'go')} ]; do sleep 0.2; done; cat ${join(project, 'go')}`,
  )

/** The lines the Shell calls wrote to mark that they ran. */
const runs = (project: string) => readFileSync(join(project, 'runs.txt'), 'utf8').trim().split('\n')

const callIds = (entry: Entry | undefined): string[] =>
  [...JSON.stringify(entry?.payload).matchAll(/"callId":"([^"]+)"/gu)].map(found => found[1]!)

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

/** A session with every official tool in a registered workspace; it chooses no loop, so the official loop drives it. */
async function officialSession(tree: ReleaseTree, project: string) {
  const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project])).body
  const at = ['--workspace', String(workspace), '--instance', String(instance)]
  const created = await cliOk(tree, ['create-session', ...EVERY_TOOL, ...at])
  return { session: String(created.body['session']), at }
}

async function askingPermission(tree: ReleaseTree, session: string) {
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
}

const send = (tree: ReleaseTree, session: string, text: string) =>
  cliOk(tree, ['send-input', '--session', session, '--text', text])

const runsEnded = (tree: ReleaseTree, session: string, count: number) =>
  pollUntil(
    `run ${String(count)} to end`,
    () => historyOf(tree, session),
    seen => seen.filter(entry => entry.kind === 'run.terminal').length >= count,
  )

const lastEnd = (entries: readonly Entry[]) =>
  JSON.stringify(entries.filter(entry => entry.kind === 'run.terminal').at(-1)?.payload)

/** The one pending card of the session, or the history once the run ended without one. */
const cardOrEnd = (tree: ReleaseTree, session: string) =>
  pollUntil(
    'a card, or the end of the run',
    async () => ({
      cards: await tree.cards({ sessionRef: session, states: ['pending'] }),
      entries: await historyOf(tree, session),
    }),
    now => now.cards.length > 0 || now.entries.some(entry => entry.kind === 'run.terminal'),
  )

const project = () => realpathSync(mkdtempSync(join(tmpdir(), 'official-walk-')))

/** A run that ended may still be closing its record: the tree stops once every execution has settled. */
const settled = (tree: ReleaseTree) =>
  pollUntil(
    'every execution to settle',
    () => unsettledExecutions(tree.storageRoot),
    n => n === 0,
  )

describe('the official loop on the release tree, as a person walks a session that chose no loop', () => {
  it(
    'a Shell call that asks a person: the card waits, and once allowed the call runs once and the run completes',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const dir = project()
      const exitCode = await onReleaseTree(
        { script: plannedModel, permission: 'bypass-permissions', extraHistoryKinds: [ONCE] },
        async tree => {
          const { session } = await officialSession(tree, dir)
          await askingPermission(tree, session)
          const marked = `echo ran >> ${join(dir, 'runs.txt')}; echo card-done`
          await send(tree, session, plan([onHost('mark that it ran', marked)], []))
          const seen = await cardOrEnd(tree, session)
          expect(seen.cards, toolResults(seen.entries).join('\n')).toHaveLength(1)
          const { card } = seen.cards[0]!
          expect(card.question).toMatchObject({
            kind: 'release',
            target: { tool: 'Shell', command: 'execute' },
          })
          expect(existsSync(join(dir, 'runs.txt'))).toBe(false)
          await answerCard(tree, card, ['--option', 'allow-once'], 'reply-card')
          const entries = await runsEnded(tree, session, 1)
          expect(lastEnd(entries)).toContain('"completed"')
          expect(toolResults(entries).join('\n')).toContain('card-done')
          expect(runs(dir)).toEqual(['ran'])
          expect(entries.filter(entry => entry.kind === ONCE)).toHaveLength(1)
          expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
          await settled(tree)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a reply with two calls: both are acted in one batch, and their results enter history in the order of the calls',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const dir = project()
      const exitCode = await onReleaseTree(
        { script: plannedModel, permission: 'bypass-permissions' },
        async tree => {
          const { session } = await officialSession(tree, dir)
          await send(
            tree,
            session,
            plan(
              [shell('say first', 'echo first-done'), shell('say second', 'echo second-done')],
              [],
            ),
          )
          const entries = await runsEnded(tree, session, 1)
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
          expect(messages.at(-1)?.kind).toBe('message.assistant')
          await settled(tree)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    'an urgent input while a call is waited on: the call goes on in the background, and the next step takes the input and asks the model',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const dir = project()
      const exitCode = await onReleaseTree(
        { script: plannedModel, permission: 'bypass-permissions' },
        async tree => {
          const { session } = await officialSession(tree, dir)
          await send(tree, session, plan([waitFor(dir)], []))
          await pollUntil('the call to run', async () => existsSync(join(dir, 'runs.txt')), Boolean)
          await cliOk(tree, [
            'interrupt-input',
            '--session',
            session,
            '--text',
            'URGENT read this first',
          ])
          const entries = await runsEnded(tree, session, 1)
          expect(existsSync(join(dir, 'go'))).toBe(false)
          expect(lastEnd(entries)).toContain('"completed"')
          const messages = entries.filter(entry => entry.kind.startsWith('message.'))
          const called = messages.findIndex(
            entry => entry.kind === 'message.assistant' && callIds(entry).length === 1,
          )
          expect(called).toBeGreaterThan(-1)
          const answered = messages.filter(entry => entry.kind === 'message.tool').flatMap(callIds)
          expect(answered).toEqual(callIds(messages[called]))
          const urgent = messages.findIndex(entry =>
            textsOf(entry.payload).join().includes('URGENT'),
          )
          expect(messages[urgent]?.kind).toBe('message.user')
          expect(urgent).toBeGreaterThan(called)
          const replied = messages.findLastIndex(entry => entry.kind === 'message.assistant')
          expect(replied).toBeGreaterThan(urgent)
          expect(toolResults(entries).join('\n')).not.toContain('RELEASED')
          writeFileSync(join(dir, 'go'), 'RELEASED')
          await settled(tree)
          expect(runs(dir)).toEqual(['go'])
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
          // A reload hands a run over only when the definition in force changed: a helper session publishes it, then a new version.
          const helper = await officialSession(tree, dir)
          const ask = planner(tree)
          const write = files('write', {
            path: `${WALKER_DIR}/AGENT.md`,
            text: walker('MARK-ONE'),
            mode: 'create',
            parents: true,
          })
          expect(await ask(helper.session, [write], [publishWalker('op-walker-1')])).toContain(
            'done OmneExtensions publish',
          )
          const created = await cliOk(tree, [
            'create-session',
            '--definition',
            'walker',
            ...helper.at,
          ])
          const session = String(created.body['session'])
          await send(tree, session, plan([waitFor(dir)], []))
          await pollUntil('the call to run', async () => existsSync(join(dir, 'runs.txt')), Boolean)
          const replaced = files('write', {
            path: `${WALKER_DIR}/AGENT.md`,
            text: walker('MARK-TWO'),
            mode: 'replace',
          })
          expect(await ask(helper.session, [replaced], [publishWalker('op-walker-2')])).toContain(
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
          expect(runs(dir)).toEqual(['go'])
          await settled(tree)
        },
      )
      expect(exitCode).toBe(0)
    },
  )

  it(
    "a program's own action under a Code call asks a person: the card says the program asks, and once allowed the program goes on",
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const dir = project()
      const exitCode = await onReleaseTree(
        { script: plannedModel, permission: 'bypass-permissions', extraHistoryKinds: [ONCE] },
        async tree => {
          const { session } = await officialSession(tree, dir)
          await askingPermission(tree, session)
          const code = [
            'const ran = await Shell.execute({ script: "echo nested-done", outside: "host" })',
            'return ran.stdout.trim()',
          ].join('\n')
          await send(
            tree,
            session,
            plan([direct('Code', { command: 'execute', intent: 'test call', code })], []),
          )
          const seen = await cardOrEnd(tree, session)
          expect(seen.cards, toolResults(seen.entries).join('\n')).toHaveLength(1)
          const { card } = seen.cards[0]!
          expect(card.question).toMatchObject({
            kind: 'release',
            target: { tool: 'Shell', command: 'execute' },
            origin: { program: true },
          })
          await answerCard(tree, card, ['--option', 'allow-once'], 'reply-nested')
          const entries = await runsEnded(tree, session, 1)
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
