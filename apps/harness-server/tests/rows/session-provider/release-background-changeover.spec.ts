// @module-tag slow
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  BATON,
  count,
  FIRST,
  heldAfterTheBaton,
  options,
  outcomesOf,
  PADDING,
  reply,
} from './changeover-support.ts'

const INTENT = 'measure one full build'
const RESULT = 'BUILD-TOOK-93-SECONDS'
const NAMED = `This is background call b1 (Shell execute: ${INTENT}).`

const letGo = (tree: ReleaseTree, file: string) =>
  writeFileSync(join(dirname(tree.storageRoot), 'workspace', file), '')

/** The agent starts a command in the background and fills its context until its session hands off, as often as
 * asked; what goes on after the last handoff says it waits. */
function agentScript(file: string, handoffs = 1) {
  const after: Asked[] = []
  const all: Asked[] = []
  const steps = [0]
  const script: GatewayScript = ({ asked }) => {
    all.push(asked)
    if (asked.mentions(BATON) && asked.by('assistant').length === 0) steps.push(0)
    if (steps.length > handoffs) {
      after.push(asked)
      return reply(asked, asked.mentions(RESULT) ? 'The build took 93 seconds.' : 'I wait for it.')
    }
    const at = (steps[steps.length - 1] ?? 0) + 1
    steps[steps.length - 1] = at
    if (at > 90) throw new Error('the long conversation did not hand off')
    if (at === 1 && steps.length === 1)
      return reply(asked, 'Measuring.', {
        id: 'measure',
        tool: 'Shell',
        command: 'execute',
        intent: INTENT,
        params: {
          script: `while [ ! -f ${file} ]; do sleep 0.1; done; echo BUILD-TOOK-$((90 + 3))-SECONDS`,
          run_in_background: true,
        },
      })
    const id = `step_${String(steps.length)}_${String(at)}`
    const step = { id, tool: 'Ask', command: 'unknown-command', params: {} }
    return reply(asked, `STEP ${String(at)}: ${PADDING}`, step)
  }
  return { after, all, script }
}

/** Every call of a request has one result after it, and every result a call before it. */
function paired({ said }: Asked): boolean {
  const calls = said.flatMap(each => each.calls.map(({ id }) => id))
  const answers = said.flatMap(each => (each.answers === undefined ? [] : [each.answers]))
  return JSON.stringify(calls.toSorted()) === JSON.stringify(answers.toSorted())
}
const times = (asked: Asked | undefined, words: string) =>
  (asked?.transcript.split(words).length ?? 0) - 1

/** The outcome was told once, by the short number and the intent, in a conversation where every call has its result. */
function heardOnce(all: readonly Asked[]): void {
  expect(all.every(paired)).toBe(true)
  const heard = all.at(-1)
  expect(times(heard, NAMED)).toBe(1)
  expect(times(heard, RESULT)).toBe(1)
}

const runsEnd = (tree: ReleaseTree, session: string, runs: number) =>
  pollUntil(
    `${String(runs)} Runs to end`,
    () => historyOf(tree, session),
    entries => count(entries, 'run.terminal') === runs && count(entries, 'run.started') === runs,
  )

it(
  'a command still running does not hold a handoff back, and the next session hears its outcome once, by its short number (C4)',
  { timeout: 480_000 },
  async () => {
    const { after, all, script } = agentScript('go-one')
    await onReleaseTree(options(script), async tree => {
      const session = await tree.startSession(FIRST)
      expect(outcomesOf(await runsEnd(tree, session, 2))).toEqual(['handed-off', 'completed'])
      expect(after.some(asked => asked.mentions(RESULT))).toBe(false)

      letGo(tree, 'go-one')
      const entries = await runsEnd(tree, session, 3)
      expect(outcomesOf(entries)).toEqual(['handed-off', 'completed', 'completed'])
      expect(count(entries, 'session.opened')).toBe(1)
      heardOnce(all)
    })
  },
)

it(
  'an outcome that comes between the baton and the next session is taken by the next session, once',
  { timeout: 480_000 },
  async () => {
    const { after, all, script } = agentScript('go-between')
    await onReleaseTree(options(script), async tree => {
      const held = heldAfterTheBaton(tree)
      const session = await tree.startSession(FIRST)
      await held.saved()
      letGo(tree, 'go-between')
      await pollUntil(
        'the outcome to be in the log',
        () => historyOf(tree, session),
        entries => entries.some(({ payload }) => JSON.stringify(payload).includes(NAMED)),
      )
      expect(after).toEqual([])
      held.letGo()
      const entries = await runsEnd(tree, session, 2)
      expect(outcomesOf(entries)).toEqual(['handed-off', 'completed'])
      heardOnce(all)
    })
  },
)

it(
  'an outcome that comes two handoffs later is told once, under the number the call had in the first session',
  { timeout: 600_000 },
  async () => {
    const { all, script } = agentScript('go-two', 2)
    await onReleaseTree(options(script), async tree => {
      const session = await tree.startSession(FIRST)
      expect(outcomesOf(await runsEnd(tree, session, 3))).toEqual([
        'handed-off',
        'handed-off',
        'completed',
      ])
      letGo(tree, 'go-two')
      const entries = await runsEnd(tree, session, 4)
      expect(count(entries, 'session.opened')).toBe(2)
      heardOnce(all)
    })
  },
)

it(
  'a process that is gone after the handoff leaves no call without a word: the next process tells how it ended, once',
  { timeout: 600_000 },
  async () => {
    const { after, all, script } = agentScript('go-never')
    let session = ''
    await onReleaseTreeRuns(options(script), [
      async tree => {
        session = await tree.startSession(FIRST)
        await runsEnd(tree, session, 2)
        expect(after.some(asked => asked.mentions(NAMED))).toBe(false)
      },
      async tree => {
        const entries = await runsEnd(tree, session, 3)
        expect(count(entries, 'session.opened')).toBe(1)
        expect(times(all.at(-1), NAMED)).toBe(1)
        expect(all.every(paired)).toBe(true)
      },
    ])
  },
)
