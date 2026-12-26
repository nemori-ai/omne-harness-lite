// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import { savedTenant } from '../r9/support.ts'
import { tenantOf } from '../support/protocol-clients.ts'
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

async function walked(steps: number) {
  const main: Asked[] = []
  const seen: { sessions: string[]; histories: (readonly Entry[])[] } = {
    sessions: [],
    histories: [],
  }
  const exitCode = await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      model: 'moonshotai/kimi-k2.7-code',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
      extraHistoryKinds: ['session.handed-off'],
      rowConfig: { 'context-compaction': { handoff: { distortionThreshold: 0.99, steps } } },
      script: longRun(main),
    },
    async (tree: ReleaseTree) => {
      const root = await tree.startSession('Do the long work to its end.')
      const tenant = tenantOf(savedTenant(tree.home))
      const read = async () => {
        const answer = await tree.clients.session['list-sessions']({ tenant, cursor: null })
        const listed = answer.outcome === 'succeeded' ? answer.body.sessions : []
        const sessions = [root, ...listed.map(item => String(item.session)).filter(s => s !== root)]
        const histories: (readonly Entry[])[] = []
        for (const session of sessions) histories.push(await historyOf(tree, session))
        const done = histories.some(entries =>
          entries.some(
            entry =>
              entry.kind === 'message.assistant' &&
              JSON.stringify(entry.payload).includes('the long work is done'),
          ),
        )
        return { sessions, histories, done }
      }
      const last = await pollUntil('the long work to end', read, state => state.done)
      seen.sessions = last.sessions
      seen.histories = last.histories
    },
  )
  expect(exitCode).toBe(0)
  const kinds = seen.histories.map(entries => entries.map(entry => entry.kind))
  return { main, sessions: seen.sessions, histories: seen.histories, kinds }
}

it(
  'goes on in the next session once the configured steps are folded, and the work reaches its end there',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const { main, sessions, histories, kinds } = await walked(8)
    expect(main.length).toBe(STEPS)
    expect(sessions.length).toBeGreaterThan(1)
    expect(kinds[0]).toContain('session.handed-off')
    expect(kinds[0]).not.toContain('run.failed')
    expect(JSON.stringify(histories[0])).not.toContain('the long work is done')
    const taken = main.find(asked => asked.mentions(BATON))
    expect(taken?.mentions('steps-reached(D=')).toBe(true)
  },
)

it(
  'control: with the line out of reach the same work ends in the session it began in',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const { main, sessions, kinds } = await walked(1_000)
    expect(main.length).toBe(STEPS)
    expect(sessions).toHaveLength(1)
    expect(kinds[0]).toContain('message.compaction')
    expect(kinds[0]).not.toContain('session.handed-off')
  },
)
