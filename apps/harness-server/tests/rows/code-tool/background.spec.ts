// @module-tag slow
// Starts the release tree with a Model script that launches Code in the background, and reads what
// the program did after the Run that launched it ended.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import type { LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import type { BuiltinExtensions } from '@omne-harness/loop-extension-contract'
import { setShell } from '../authorization/release-flow-support.ts'
import { tenantOf as extensionTenantOf } from '../loop-extension/support.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  likeARealModel,
  onReleaseTree,
  pollUntil,
  toolCalls,
  toolCallsByRequest,
  toolResults,
  unsettledExecutions,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const REMINDER = 'message.system_reminder'

// The program waits for a file the test writes after the Run ended, then calls one more tool.
const AFTER_THE_RUN = [
  'await Shell.execute({ script: "while [ ! -f go ]; do sleep 0.1; done; echo waited" })',
  'const a = await Files.read({ path: "a.txt" })',
  'return { read: a.text }',
].join('\n')

// The program is refused one call and goes on to the next: what it was told is what it returns.
const ONE_REFUSED = [
  'let shell',
  'try { shell = (await Shell.execute({ script: "echo never-done" })).stdout }',
  'catch (error) { shell = { kind: error.kind, effect: error.effect, message: String(error.message) } }',
  'const a = await Files.read({ path: "a.txt" })',
  'return { shell, read: a.text }',
].join('\n')

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}
const GUARDED = 'the guard does not let a program run Shell'
const NOBODY = 'nobody can approve this call'

function workspace(tree: ReleaseTree): string {
  const directory = join(dirname(tree.storageRoot), 'workspace')
  mkdirSync(directory, { recursive: true })
  return directory
}

const launched = (opening: string, code: string) =>
  likeARealModel(
    toolCallsByRequest(body =>
      body.includes(opening) && !body.includes('"role":"tool"')
        ? [
            {
              id: 'call_background_code',
              tool: 'Code',
              arguments: JSON.stringify({
                command: 'execute',
                intent: 'run it in the background',
                code,
                run_in_background: true,
              }),
            },
          ]
        : [],
    ),
    { ownReply: 0 },
  )

const callsOf = (tree: ReleaseTree, tool: string) =>
  toolCalls(tree.storageRoot).filter(row => row.tool === tool)

const runsEnded = (entries: Awaited<ReturnType<typeof historyOf>>) =>
  entries.filter(entry => entry.kind === 'run.terminal').length

/** Polls like pollUntil, and says what the program's calls and the server looked like when it gave up. */
async function soon<T>(
  tree: ReleaseTree,
  what: string,
  read: () => T | Promise<T>,
  done: (value: T) => boolean,
  withinMs = 60_000,
): Promise<T> {
  const until = Date.now() + withinMs
  for (;;) {
    const value = await read()
    if (done(value)) return value
    if (Date.now() > until) {
      const calls = toolCalls(tree.storageRoot).map(row => [row.tool, row.phase, row.delivery])
      const server = tree.serverOutput().slice(-25).join('\n')
      throw new Error(
        `${what} did not happen.\ncalls: ${JSON.stringify(calls)}\nserver:\n${server}`,
      )
    }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
}

it(
  'CODE-A14 a program launched in the background calls an allowed tool after its Run ended, and its outcome comes back as a reminder',
  { timeout: 240_000 },
  async () => {
    const OPENING = 'start: a program in the background'
    const exit = await onReleaseTree(
      {
        script: launched(OPENING, AFTER_THE_RUN),
        permission: 'bypass-permissions',
        extraHistoryKinds: [REMINDER],
      },
      async tree => {
        const directory = workspace(tree)
        writeFileSync(join(directory, 'a.txt'), 'hello world')
        const session = await tree.startSession(OPENING)
        const first = await pollUntil(
          'the Run that launched the program to end',
          () => historyOf(tree, session),
          entries => runsEnded(entries) === 1,
        )
        expect(toolResults(first).join('\n')).toContain('background')
        expect(callsOf(tree, 'Code')).toHaveLength(1)
        expect(callsOf(tree, 'Files')).toHaveLength(0)
        expect(unsettledExecutions(tree.storageRoot, session)).toBe(1)
        const listed = await tree.clients.session['list-background-calls']({
          tenant: tenantOf(savedTenant(tree.home)),
          session: sessionRef(session),
        })
        expect(listed).toMatchObject({
          outcome: 'succeeded',
          body: {
            calls: [
              {
                id: expect.stringMatching(/\S/u),
                label: { tool: 'Code', command: 'execute', intent: 'run it in the background' },
                source: 'launched',
                status: 'running',
              },
            ],
          },
        })

        writeFileSync(join(directory, 'go'), '')
        const told = await soon(
          tree,
          'the outcome of the program to reach the session log',
          () => historyOf(tree, session),
          entries =>
            entries.some(
              entry =>
                entry.kind === REMINDER && JSON.stringify(entry.payload).includes('hello world'),
            ),
        )
        expect(runsEnded(told)).toBeGreaterThan(0)
        expect(callsOf(tree, 'Shell')).toHaveLength(1)
        expect(callsOf(tree, 'Files')).toHaveLength(1)

        await pollUntil(
          'the Run the outcome wakes to end',
          () => historyOf(tree, session),
          entries => runsEnded(entries) >= 2,
        )
        const reminders = (await historyOf(tree, session)).filter(
          entry => entry.kind === REMINDER && JSON.stringify(entry.payload).includes('hello world'),
        )
        expect(reminders).toHaveLength(1)
        await pollUntil(
          'every execution to settle',
          async () => unsettledExecutions(tree.storageRoot, session),
          count => count === 0,
        )
      },
    )
    expect(exit).toBe(0)
  },
)

/** Launches ONE_REFUSED in the background and gives the reminder its outcome came back as. */
async function refusedOne(tree: ReleaseTree, opening: string) {
  writeFileSync(join(workspace(tree), 'a.txt'), 'hello world')
  const session = await tree.startSession(opening)
  const outcomeIn = (entries: Awaited<ReturnType<typeof historyOf>>) =>
    entries
      .filter(entry => entry.kind === REMINDER)
      .map(entry => JSON.stringify(entry.payload).replaceAll('\\', ''))
      .find(text => text.includes('hello world'))
  const told = await soon(
    tree,
    'the outcome of the program to reach the session log',
    () => historyOf(tree, session),
    entries => outcomeIn(entries) !== undefined,
  )
  const outcome = outcomeIn(told) ?? ''
  expect(callsOf(tree, 'Shell')).toHaveLength(0)
  expect(callsOf(tree, 'Files')).toHaveLength(1)
  expect(await tree.cards({ sessionRef: session })).toHaveLength(0)
  await pollUntil(
    'every execution to settle',
    async () => unsettledExecutions(tree.storageRoot, session),
    count => count === 0,
  )
  return outcome
}

it.each(['deny', 'ask'] as const)(
  'CODE-A17 CODE-A18 in a program in the background, a tool set to %s is refused with no card, and the next call goes on',
  { timeout: 240_000 },
  async pick => {
    const OPENING = `start: a background program with Shell on ${pick}`
    const exit = await onReleaseTree(
      {
        script: launched(OPENING, ONE_REFUSED),
        permission: 'auto_permission',
        extraHistoryKinds: [REMINDER],
      },
      async tree => {
        await pollUntil(
          'the gate of Shell to be written',
          () =>
            setShell(tree, pick, `shell-${pick}`).then(
              () => true,
              () => false,
            ),
          written => written,
        )
        const outcome = await refusedOne(tree, OPENING)
        expect(outcome).toContain('"kind":"denied"')
        expect(outcome).toContain('"effect":"none"')
        if (pick === 'ask') expect(outcome).toContain(NOBODY)
        else expect(outcome).not.toContain(NOBODY)
      },
    )
    expect(exit).toBe(0)
  },
)

it(
  'CODE-A17 in a program in the background, a call an extension vetoes is refused with its reason, and the next call goes on',
  { timeout: 240_000 },
  async () => {
    const OPENING = 'start: a background program under a guard'
    const exit = await onReleaseTree(
      {
        script: launched(OPENING, ONE_REFUSED),
        permission: 'bypass-permissions',
        extraHistoryKinds: [REMINDER],
      },
      async tree => {
        const builtins = tree.scope.get('loopExtensionBuiltins') as BuiltinExtensions
        builtins.register('guard', async input => {
          const asked = JSON.stringify(input)
          return {
            kind: 'output',
            value:
              asked.includes('/nested/') && asked.includes('"Shell"')
                ? { kind: 'veto', reason: GUARDED }
                : { kind: 'observed' },
          }
        })
        const tenant = await extensionTenantOf(tree)
        await tenant.publish(GUARD)
        await tenant.run('guard', true)
        const outcome = await refusedOne(tree, OPENING)
        expect(outcome).toContain('"kind":"denied"')
        expect(outcome).toContain(GUARDED)
      },
    )
    expect(exit).toBe(0)
  },
)
