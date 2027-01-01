// @module-tag slow
// Starts the release tree with a Model script that launches Code in the background, and reads what
// the program did after the Run that launched it ended.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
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
  toolCallsByRequest,
  toolResults,
  unsettledExecutions,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { modelTextsOf, textsOf } from '../../support/texts.ts'
import {
  AFTER_THE_RUN,
  REMINDER,
  callsOf,
  childrenOf,
  codeReference,
  runsEnded,
  soon,
  workspace,
} from './background-support.ts'

// The program logs a line, waits for a file the test writes, and logs another.
const LOGS_AS_IT_GOES = [
  'console.log("phase one of two")',
  'await Shell.execute({ script: "while [ ! -f go ]; do sleep 0.1; done; echo waited" })',
  'console.log("phase two of two")',
  'return { done: true }',
].join('\n')

// The program is refused one call and goes on to the next: what it was told is what it returns.
const ONE_REFUSED = [
  'let shell',
  'try { shell = (await Shell.execute({ script: "echo never-done", outside: "host" })).stdout }',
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

const inBackground = (code: string) => ({
  id: 'call_background_code',
  tool: 'Code',
  arguments: JSON.stringify({
    command: 'execute',
    intent: 'run it in the background',
    code,
    run_in_background: true,
  }),
})

const launched = (opening: string, code: string) =>
  likeARealModel(
    toolCallsByRequest(asked =>
      asked.mentions(opening) && asked.by('tool').length === 0 ? [inBackground(code)] : [],
    ),
    { ownReply: 0 },
  )

// After the placeholder the model makes one more call in the foreground, so the Run that launched the program stays active.
const launchedThenHeld = (opening: string, code: string) => {
  let held = false
  return likeARealModel(
    toolCallsByRequest(asked => {
      if (asked.mentions(opening) && asked.by('tool').length === 0) return [inBackground(code)]
      if (held) return []
      held = true
      return [
        {
          id: 'call_hold',
          tool: 'Shell',
          arguments: JSON.stringify({
            command: 'execute',
            intent: 'hold the run',
            params: { script: 'sleep 120; echo held-done' },
          }),
        },
      ]
    }),
    { ownReply: 0 },
  )
}

// One call ends, two run on, and one more would follow them.
const SLOW = [
  'const quick = await Shell.execute({ script: "echo quick-done" })',
  'const rest = await Promise.all([',
  '  Shell.execute({ script: "sleep 90; echo a-done" }),',
  '  Shell.execute({ script: "sleep 90; echo b-done" }),',
  '])',
  'const late = await Files.read({ path: "a.txt" })',
  'return { quick: quick.stdout, rest: rest.map(one => one.stdout), late: late.text }',
].join('\n')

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

it(
  'CODE-A20 cancelling the Run that launched it leaves a program in the background running: its call goes on and its outcome still comes back',
  { timeout: 300_000 },
  async () => {
    const OPENING = 'start: a background program under a Run that is cancelled'
    const exit = await onReleaseTree(
      {
        script: launchedThenHeld(OPENING, AFTER_THE_RUN),
        permission: 'bypass-permissions',
        extraHistoryKinds: [REMINDER],
      },
      async tree => {
        const directory = workspace(tree)
        writeFileSync(join(directory, 'a.txt'), 'hello world')
        const session = await tree.startSession(OPENING)
        const reference = await codeReference(tree)
        await soon(
          tree,
          'the command of the program and the command that holds the Run to run',
          async () => callsOf(tree, 'Shell'),
          rows => rows.length === 2,
        )
        const started = (await historyOf(tree, session)).find(entry => entry.kind === 'run.started')
        const run = (started?.payload as { run?: string } | undefined)?.run
        if (run === undefined) throw new Error('no Run started')
        const cancelled = await tree.cli(['cancel-run', '--session', session, '--run', run])
        expect(cancelled.status, cancelled.stderr).toBe(0)
        await pollUntil(
          'the cancelled Run to end',
          () => historyOf(tree, session),
          entries => runsEnded(entries) === 1,
        )
        expect(await childrenOf(tree, reference)).toMatchObject([
          { ordinal: 1, tool: 'Shell', state: 'running' },
        ])
        expect(callsOf(tree, 'Files')).toHaveLength(0)

        writeFileSync(join(directory, 'go'), '')
        await soon(
          tree,
          'the outcome of the program to reach the session log',
          () => historyOf(tree, session),
          entries =>
            entries.some(
              entry =>
                entry.kind === REMINDER && JSON.stringify(entry.payload).includes('hello world'),
            ),
        )
        expect(callsOf(tree, 'Files')).toHaveLength(1)
        expect(toolResults(await historyOf(tree, session)).join('\n')).not.toContain('held-done')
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

it(
  'CODE-A21 stopping a program in the background ends it: the calls it still has say stopped one by one, the one that completed stays, and no new call is made',
  { timeout: 300_000 },
  async () => {
    const OPENING = 'start: a background program that is stopped'
    const exit = await onReleaseTree(
      {
        script: launched(OPENING, SLOW),
        permission: 'bypass-permissions',
        extraHistoryKinds: [REMINDER],
      },
      async tree => {
        writeFileSync(join(workspace(tree), 'a.txt'), 'hello world')
        const session = await tree.startSession(OPENING)
        const reference = await codeReference(tree)
        await pollUntil(
          'the Run that launched the program to end',
          () => historyOf(tree, session),
          entries => runsEnded(entries) === 1,
        )
        await soon(
          tree,
          'the two slow commands to run',
          () => childrenOf(tree, reference),
          items => items.filter(item => item.state === 'running').length === 2,
        )
        const stopped = await tree.cli([
          'calls',
          'stop',
          '--session',
          session,
          '--call',
          reference,
          '--reason',
          'stop the program in the background',
        ])
        expect(stopped.status, stopped.stderr).toBe(0)
        const asked = Date.now()
        const after = await soon(
          tree,
          'every position to have an end',
          () => childrenOf(tree, reference),
          items =>
            items.length === 3 &&
            items.every(item => !['running', 'queued', 'waiting'].includes(item.state)),
        )
        expect(after.map(item => item.state)).toEqual(['completed', 'stopped', 'stopped'])
        expect(Date.now() - asked).toBeLessThan(45_000)
        expect(callsOf(tree, 'Files')).toHaveLength(0)
        await pollUntil(
          'every execution to settle',
          async () => unsettledExecutions(tree.storageRoot, session),
          count => count === 0,
        )
        const reminders = (await historyOf(tree, session)).filter(({ kind }) => kind === REMINDER)
        const told = reminders.flatMap(entry => modelTextsOf(entry.payload)).join('\n')
        const kept = reminders
          .flatMap(entry => textsOf(entry.payload))
          .filter(text => text.startsWith('{"calls":'))
          .map(text => JSON.parse(text) as { calls: { state: string }[] })
        expect(kept.map(({ calls }) => calls.map(({ state }) => state))).toEqual([
          ['completed', 'stopped', 'stopped'],
        ])
        expect(told).toContain('1 completed, 2 interrupted')
        expect(told).not.toContain('a-done')
        expect(told).not.toContain('hello world')
      },
    )
    expect(exit).toBe(0)
  },
)

it(
  'CODE-A14 a program in the background still makes its next call after the session ran another Run in between',
  { timeout: 300_000 },
  async () => {
    const OPENING = 'start: a background program across another Run'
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
        await pollUntil(
          'the Run that launched the program to end',
          () => historyOf(tree, session),
          entries => runsEnded(entries) === 1,
        )
        const sent = await tree.cli([
          'send-input',
          '--session',
          session,
          '--text',
          'and meanwhile?',
        ])
        expect(sent.status, sent.stderr).toBe(0)
        await pollUntil(
          'the Run in between to end',
          () => historyOf(tree, session),
          entries => runsEnded(entries) === 2,
        )
        writeFileSync(join(directory, 'go'), '')
        const outcomeOf = (entries: Awaited<ReturnType<typeof historyOf>>) =>
          entries
            .filter(entry => entry.kind === REMINDER)
            .map(entry => JSON.stringify(entry.payload))
            .find(text => text.includes('background call'))
        const told = await soon(
          tree,
          'the outcome of the program to reach the session log',
          () => historyOf(tree, session),
          entries => outcomeOf(entries) !== undefined,
        )
        expect(outcomeOf(told)).toContain('hello world')
        expect(callsOf(tree, 'Files')).toHaveLength(1)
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

it(
  'CODE-A14 a second program in the background of the same Run still makes its calls after the first one ended and its outcome was told',
  { timeout: 300_000 },
  async () => {
    const OPENING = 'start: two background programs in one Run'
    let requests = 0
    const script = likeARealModel(
      toolCallsByRequest(asked => {
        if (!asked.mentions(OPENING)) return []
        requests += 1
        if (requests === 1) return [{ ...inBackground('return "first-done"'), id: 'call_first' }]
        return requests === 2 ? [{ ...inBackground(AFTER_THE_RUN), id: 'call_second' }] : []
      }),
      { ownReply: 0 },
    )
    const exit = await onReleaseTree(
      { script, permission: 'bypass-permissions', extraHistoryKinds: [REMINDER] },
      async tree => {
        const directory = workspace(tree)
        writeFileSync(join(directory, 'a.txt'), 'hello world')
        const session = await tree.startSession(OPENING)
        const outcomes = (entries: Awaited<ReturnType<typeof historyOf>>) =>
          entries
            .filter(entry => entry.kind === REMINDER)
            .map(entry => JSON.stringify(entry.payload))
            .filter(text => text.includes('background call'))
        await soon(
          tree,
          'the outcome of the first program to be told and both to have been launched',
          () => historyOf(tree, session),
          entries =>
            outcomes(entries).some(text => text.includes('first-done')) &&
            callsOf(tree, 'Code').length === 2,
        )
        await soon(
          tree,
          'the command of the second program to run',
          async () => callsOf(tree, 'Shell'),
          rows => rows.length === 1,
        )
        await new Promise(resolve => setTimeout(resolve, 5_000))
        expect(unsettledExecutions(tree.storageRoot, session)).toBeGreaterThan(0)
        writeFileSync(join(directory, 'go'), '')
        const told = await soon(
          tree,
          'the outcome of the second program to reach the session log',
          () => historyOf(tree, session),
          entries => outcomes(entries).length === 2,
        )
        expect(outcomes(told).join('\n')).toContain('hello world')
        expect(callsOf(tree, 'Files')).toHaveLength(1)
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

it(
  'CODE-A22 the lines a program in the background logs are read from its output while it still runs, and the outcome keeps the whole console',
  { timeout: 300_000 },
  async () => {
    const OPENING = 'start: a background program that logs as it goes'
    const exit = await onReleaseTree(
      {
        script: launched(OPENING, LOGS_AS_IT_GOES),
        permission: 'bypass-permissions',
        extraHistoryKinds: [REMINDER],
      },
      async tree => {
        const directory = workspace(tree)
        const session = await tree.startSession(OPENING)
        const reference = await codeReference(tree)
        await pollUntil(
          'the Run that launched the program to end',
          () => historyOf(tree, session),
          entries => runsEnded(entries) === 1,
        )
        const output = () =>
          tree.cli(['calls', 'output', '--session', session, '--call', reference])
        const running = await soon(
          tree,
          'the first line of the program to be readable from its output',
          output,
          read => read.stdout.includes('phase one of two'),
        )
        expect(running.status, running.stderr).toBe(0)
        expect(running.stdout).not.toContain('phase two of two')
        expect(running.stderr).toContain('read on with --after')
        expect(callsOf(tree, 'Shell')).toHaveLength(1)

        writeFileSync(join(directory, 'go'), '')
        const outcomes = (entries: Awaited<ReturnType<typeof historyOf>>) =>
          entries
            .filter(entry => entry.kind === REMINDER)
            .map(entry => JSON.stringify(entry.payload))
            .filter(text => text.includes('phase two of two'))
        const told = await soon(
          tree,
          'the outcome of the program to reach the session log',
          () => historyOf(tree, session),
          entries => outcomes(entries).length > 0,
        )
        expect(outcomes(told)).toHaveLength(1)
        expect(outcomes(told)[0]).toContain('phase one of two')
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
