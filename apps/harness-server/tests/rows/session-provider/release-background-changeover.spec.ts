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

type Next = Readonly<{ command: string; params: object }>
const letGo = (tree: ReleaseTree, file: string) =>
  writeFileSync(join(dirname(tree.storageRoot), 'workspace', file), '')

/** The agent starts a command in the background and fills its context until its session hands off, as often as
 * asked; what goes on after the last handoff says it waits. */
function agentScript(file: string, { handoffs = 1, next = [] as readonly Next[] } = {}) {
  const after: Asked[] = []
  const all: Asked[] = []
  const steps = [0]
  const script: GatewayScript = ({ asked }) => {
    all.push(asked)
    if (asked.mentions(BATON) && asked.by('assistant').length === 0) steps.push(0)
    if (steps.length > handoffs) {
      after.push(asked)
      const call = next[after.length - 1]
      if (call !== undefined)
        return reply(asked, 'On it.', {
          ...call,
          id: `next_${String(after.length)}`,
          tool: 'BkgToolCalls',
        })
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
/** The value a request tells of a block, as the last full account of the runtime context has it. */
function toldBy(asked: Asked | undefined, key: string): unknown {
  const told = new RegExp(`<block key="${key}"[^>]*>\\n(.*)\\n</block>`, 'gu')
  const last = [...(asked?.transcript.matchAll(told) ?? [])].at(-1)?.[1]
  return last === undefined ? undefined : (JSON.parse(last) as { value: unknown }).value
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
      // What the next session is told before its first request: what still runs, and where it stands (C5, C6).
      const [begins] = after
      expect(toldBy(begins, 'session.background-calls')).toMatchObject({
        calls: [{ id: 'b1', call: 'Shell execute', intent: INTENT, started_in_session: 1 }],
      })
      expect(toldBy(begins, 'session.lineage')).toMatchObject({
        conversation: session,
        this_session: 2,
        handoffs_so_far: 1,
        sessions: [{ session: 1 }, { session: 2 }],
      })
      expect(toldBy(all[0], 'session.background-calls')).toBeUndefined()
      expect(toldBy(all[0], 'session.lineage')).toBeUndefined()

      letGo(tree, 'go-one')
      const entries = await runsEnd(tree, session, 3)
      expect(outcomesOf(entries)).toEqual(['handed-off', 'completed', 'completed'])
      expect(count(entries, 'session.opened')).toBe(1)
      heardOnce(all)
      expect(all.at(-1)?.transcript).toMatch(/session\.background-calls[^\n]*\n\(no value\)/u)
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
    const { all, script } = agentScript('go-two', { handoffs: 2 })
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
      // From the first handoff on every request tells both, also after the next session compacted in place.
      const since = all.slice(all.findIndex(asked => asked.mentions(BATON)))
      expect(since.some(asked => asked.mentions('OMNE_FOLD_META'))).toBe(true)
      const running = since.filter(asked => !asked.mentions(NAMED))
      expect(running.map(asked => toldBy(asked, 'session.background-calls'))).toEqual(
        running.map(() =>
          expect.objectContaining({
            calls: [expect.objectContaining({ id: 'b1', started_in_session: 1 })],
          }),
        ),
      )
      const at = since.map(
        asked => (toldBy(asked, 'session.lineage') as { this_session?: number })?.this_session,
      )
      expect(new Set(at)).toEqual(new Set([2, 3]))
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

it(
  'the next session lists, reads and stops a call of the first by its short number, and is told that it stopped (C5)',
  { timeout: 480_000 },
  async () => {
    const id = 'b1'
    const next = [
      { command: 'list', params: {} },
      { command: 'output', params: { id } },
      { command: 'terminate', params: { id, reason: 'nobody needs it' } },
    ]
    const { after, all, script } = agentScript('go-nowhere', { next })
    await onReleaseTree(options(script), async tree => {
      const session = await tree.startSession(FIRST)
      await pollUntil(
        'the stopped call to end',
        () => historyOf(tree, session),
        entries => entries.some(({ payload }) => JSON.stringify(payload).includes(NAMED)),
      )
      expect(outcomesOf(await runsEnd(tree, session, 2))).toEqual(['handed-off', 'completed'])
      const answers = ['next_1', 'next_2', 'next_3'].map(call =>
        after.map(asked => asked.answerTo(call)).find(answer => answer !== undefined),
      )
      expect(answers[0]).toContain(INTENT)
      for (const answer of answers) expect(answer).toMatch(/^done BkgToolCalls/u)
      expect(all.every(paired)).toBe(true)
    })
  },
)
