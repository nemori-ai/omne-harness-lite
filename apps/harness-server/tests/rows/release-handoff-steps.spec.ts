// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
  type ReleaseTree,
} from '../support/release-tree.ts'

const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)
const STEPS = 24

const call = (at: number) => ({
  index: 0,
  id: `call_${String(at)}`,
  type: 'function',
  function: { name: 'Ask', arguments: '{"command":"unknown-command","params":{}}' },
})

/** One Run of a fixed number of steps, each long enough that a few of them call for a compaction. */
function longRun(main: Asked[]): GatewayScript {
  return ({ asked }) => {
    main.push(asked)
    const at = main.length
    const last = at >= STEPS
    const content = last ? 'the long work is done' : `STEP ${String(at)}: ${PADDING}`
    const serving = { model: asked.model, provider: 'Moonshot AI' }
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        { ...serving, choices: [{ delta: { content } }] },
        ...(last ? [] : [{ ...serving, choices: [{ delta: { tool_calls: [call(at)] } }] }]),
        { choices: [{ delta: {}, finish_reason: last ? 'stop' : 'tool_calls' }] },
      ]),
    }
  }
}

async function walked(
  steps: number,
): Promise<Readonly<{ main: Asked[]; entries: readonly Entry[] }>> {
  const main: Asked[] = []
  let entries: readonly Entry[] = []
  const exitCode = await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      model: 'moonshotai/kimi-k2.7-code',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
      extraHistoryKinds: ['session.handed-off', 'session.opened'],
      rowConfig: { 'context-compaction': { handoff: { distortionThreshold: 0.99, steps } } },
      script: longRun(main),
    },
    async (tree: ReleaseTree) => {
      const session = await tree.startSession('Do the long work to its end.')
      entries = await pollUntil('the long work to end', () => historyOf(tree, session), isDone)
    },
  )
  expect(exitCode).toBe(0)
  return { main, entries }
}
const isDone = (entries: readonly Entry[]): boolean =>
  entries.some(
    ({ kind, payload }) =>
      kind === 'message.assistant' && JSON.stringify(payload).includes('the long work is done'),
  )

it(
  'goes on in the next session once the configured steps are folded, and the work reaches its end there',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const { main, entries } = await walked(8)
    expect(main.length).toBe(STEPS)
    const kinds = entries.map(({ kind }) => kind)
    expect(kinds).toContain('session.handed-off')
    expect(kinds).not.toContain('run.failed')
    expect(isDone(entries.slice(0, kinds.indexOf('session.opened')))).toBe(false)
    const taken = main.find(asked => asked.mentions(BATON))
    expect(taken?.mentions('steps-reached(D=')).toBe(true)
  },
)

it(
  'control: with the line out of reach the same work ends in the session it began in',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const { main, entries } = await walked(1_000)
    expect(main.length).toBe(STEPS)
    const kinds = entries.map(({ kind }) => kind)
    expect(kinds).toContain('message.compaction')
    expect(kinds).not.toContain('session.opened')
  },
)
