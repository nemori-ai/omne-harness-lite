// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { answeringDecisions, type AskedDecision } from '../../support/decisions-script.ts'
import { onReleaseTree, sse } from '../../support/release-tree.ts'
import { ASKED, confirmedToTheEnd, proposed, PROPOSE, reminders } from './journey.ts'

const COMPACTED = 'The context of this session was compacted. Its goal still stands'
const PADDING = 'memo '.repeat(12_000)

type Delta = Readonly<Record<string, unknown>>
const call = (id: string, name: string, args: string): Delta => ({
  tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: args } }],
})

/**
 * The scripted agent: it proposes the goal when asked for one; once the goal stands it fills its
 * context with long replies and a call each, until the context was compacted; then it stops.
 */
function agentScript(main: Asked[], summaries: Asked[], compacted: () => boolean): GatewayScript {
  return ({ asked }) => {
    const serving = { model: asked.model }
    const reply = (deltas: readonly Delta[], finish: string) => ({
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        ...deltas.map(delta => ({ ...serving, choices: [{ delta }] })),
        { choices: [{ delta: {}, finish_reason: finish }] },
      ]),
    })
    if (asked.mentions('Summarize the conversation so far for a later request')) {
      summaries.push(asked)
      return reply([{ content: 'unexpected model summary' }], 'stop')
    }
    main.push(asked)
    if (main.length > 30) throw new Error('the long conversation did not trigger compaction')
    if (compacted() || !asked.mentions(ASKED)) return reply([{ content: 'done' }], 'stop')
    if (!asked.mentions(PROPOSE.id))
      return reply([call(PROPOSE.id, PROPOSE.tool, PROPOSE.arguments)], 'tool_calls')
    const step = `call_pad_${String(main.length)}`
    const unknown = JSON.stringify({ command: 'unknown-command', params: {} })
    return reply(
      [{ content: `STEP ${String(main.length)}: ${PADDING}` }, call(step, 'Ask', unknown)],
      'tool_calls',
    )
  }
}

it(
  'after the context of a session was compacted, the agent is told what its goal is for and what is still open, once, before its next request',
  { timeout: 300_000 },
  async () => {
    const main: Asked[] = []
    const summaries: Asked[] = []
    const judged: AskedDecision[] = []
    let compacted = false
    const script = answeringDecisions(
      agentScript(main, summaries, () => compacted),
      () => ({ criterion: 'holds' }),
      judged,
    )
    // One result may be unacknowledged while the next turn asks for the model.
    const options = {
      script,
      permission: 'bypass-permissions',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
      extraHistoryKinds: ['message.system_reminder', 'message.compaction'],
    }
    await onReleaseTree(options, async tree => {
      const { session, card, agent, goals } = await proposed(tree)
      const entries = await confirmedToTheEnd(tree, session, card, found => {
        if (found.some(entry => entry.kind === 'message.compaction')) compacted = true
      })
      expect(summaries).toHaveLength(0)
      expect(entries.filter(entry => entry.kind === 'message.compaction')).toHaveLength(1)

      const told = reminders(entries).filter(text => text.includes(COMPACTED))
      expect(told).toHaveLength(1)
      expect(told[0]).toContain('Purpose: 把改动说明写进 CHANGELOG')
      expect(told[0]).toContain('Still open:\n- [A1] 改动说明写进了 CHANGELOG：没读过')
      const after = main.at(-1)?.transcript ?? ''
      expect(after).toContain('[OMNE_WZ_SPINE_V3]')
      expect(after.split(COMPACTED)).toHaveLength(2)
      expect(after).toContain('Purpose: 把改动说明写进 CHANGELOG')
      expect(main.slice(0, -1).some(asked => asked.mentions(COMPACTED))).toBe(false)

      expect(judged).toHaveLength(1)
      expect(await goals.read(agent, session)).toMatchObject({
        kind: 'done',
        value: { state: { status: 'settled', outcome: { kind: 'achieved' }, rounds: 0 } },
      })
    })
  },
)
