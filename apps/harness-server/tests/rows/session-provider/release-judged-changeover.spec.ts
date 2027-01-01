// @module-tag slow
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { historyOf, onReleaseTree, pollUntil, type Entry } from '../../support/release-tree.ts'
import { setShell } from '../authorization/release-flow-support.ts'
import { workspace } from '../code-tool/background-support.ts'
import { BATON, count, FIRST, options, outcomesOf, PADDING, reply } from './changeover-support.ts'

/** Runs Shell once and waits in it, runs it again once the test lets go, and returns what the second call was told. */
const PROGRAM = [
  'await Shell.execute({ script: "while [ ! -f go ]; do sleep 0.1; done; echo waited" })',
  'let second',
  'try { second = (await Shell.execute({ script: "echo ran-again", outside: "host" })).stdout }',
  'catch (error) { second = { kind: error.kind, effect: error.effect } }',
  'const a = await Files.read({ path: "a.txt" })',
  'return { second, read: a.text }',
].join('\n')

/** The agent starts the program in the background, then fills its context until its session hands off. */
function launching(): GatewayScript {
  let before = 0
  return ({ asked }) => {
    if (asked.mentions(BATON)) return reply(asked, 'I wait for the program.')
    before += 1
    if (before > 90) throw new Error('the long conversation did not hand off')
    if (before > 1)
      return reply(asked, `STEP ${String(before)}: ${PADDING}`, {
        id: `step_${String(before)}`,
        tool: 'Ask',
        command: 'unknown-command',
        params: {},
      })
    const answer = reply(asked, 'Starting.', {
      id: 'program',
      tool: 'Code',
      command: 'execute',
      params: {},
    })
    const args = JSON.stringify({
      command: 'execute',
      intent: 'run it in the background',
      code: PROGRAM,
      run_in_background: true,
    })
    return { ...answer, body: withArguments(String(answer.body), args) }
  }
}

/** Code takes its fields beside the command, not in `params` as the other tools do. */
const withArguments = (body: string, args: string) =>
  body.replace(/"arguments":"(?:[^"\\]|\\.)*"/u, () => `"arguments":${JSON.stringify(args)}`)

type Block = Readonly<{ visibility?: Readonly<{ toModel: boolean }> }>
/** What the model is told of the program: the list of its calls, kept for the person, repeats what the program wrote. */
const outcomeIn = (entries: readonly Entry[]) =>
  entries
    .filter(({ kind }) => kind === 'message.system_reminder')
    .map(({ payload }) => (payload as { message: { blocks: readonly Block[] } }).message.blocks)
    .map(blocks => JSON.stringify(blocks.filter(block => block.visibility?.toModel !== false)))
    .find(text => text.includes('This is background call b1'))

it.each([
  { set: 'to deny', told: '\\"kind\\":\\"denied\\"', not: 'ran-again' },
  { set: 'to nothing new', told: 'ran-again', not: 'denied' },
] as const)(
  'a program a session before the handoff left running is judged by what the person set since: Shell set $set (SE-74)',
  { timeout: 480_000 },
  async ({ set, told, not }) => {
    const wanted = { ...options(launching()), permission: 'auto_permission' }
    await onReleaseTree(wanted, async tree => {
      const directory = workspace(tree)
      writeFileSync(join(directory, 'a.txt'), 'hello world')
      const setTo = (to: 'deny' | 'auto', operation: string) =>
        pollUntil(
          `Shell to be set to ${to}`,
          () =>
            setShell(tree, to, operation).then(
              () => true,
              () => false,
            ),
          written => written,
        )
      await setTo('auto', 'shell-at-first')
      const session = await tree.startSession(FIRST)
      const before = await pollUntil(
        'the next session to wait for the program',
        () => historyOf(tree, session),
        entries => count(entries, 'run.terminal') === 2 && count(entries, 'session.opened') === 1,
      )
      expect(outcomesOf(before)).toEqual(['handed-off', 'completed'])
      expect(outcomeIn(before)).toBeUndefined()

      if (set === 'to deny') await setTo('deny', 'shell-after-the-handoff')
      writeFileSync(join(directory, 'go'), '')
      const after = await pollUntil(
        'the program to end',
        () => historyOf(tree, session),
        entries => outcomeIn(entries) !== undefined,
      )
      const outcome = outcomeIn(after) ?? ''
      expect(outcome.replaceAll('\\\\', '\\')).toContain(told)
      expect(outcome).not.toContain(not)
      expect(outcome).toContain('hello world')
    })
  },
)
