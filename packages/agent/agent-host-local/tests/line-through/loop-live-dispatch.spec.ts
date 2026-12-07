// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData, LoopRecordEntry } from '@omne-harness/agent-contract'
import { appendedTo, listen } from './loop-world.ts'
import { loopsOf } from './test-loops.ts'
import { openW2World, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const ENDS = ['report', 'failed', 'withdrawn', 'blocked']
const finish = { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } }

/** A live loop whose agent node takes the loop it dispatches to from its data; it opens a live call only when that fails. */
const dispatching = (chosen: string) =>
  ({
    start: 'take',
    vars: { chosen, out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'ask' } } },
      ask: {
        kind: 'agent',
        agent: "'helper'",
        instruction: "'sum it up'",
        loop: 'chosen',
        exits: Object.fromEntries(
          ENDS.map(end => [
            end,
            { to: end === 'failed' ? 'open' : 'end', set: { out: `'outcome: ${end}'` } },
          ]),
        ),
      },
      open: {
        kind: 'live_open',
        model: "'v-1'",
        instructions: "'talk'",
        exits: Object.fromEntries(['opened', 'failed', 'blocked'].map(end => [end, { to: 'end' }])),
      },
      end: finish,
    },
  }) as LoopData
const plain = {
  start: 'take',
  vars: { out: null },
  nodes: { take: { kind: 'take', exits: { taken: { to: 'end' } } }, end: finish },
} as LoopData

async function ran(chosen: string, name: string) {
  const loops = loopsOf({ tested: dispatching(chosen), talking: dispatching('plain'), plain })
  const w = await openW2World({
    model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' as const }),
    tool: () => ({ content: [replyText('r', 'the report')] }),
    loops,
  })
  worlds.push(w)
  listen(w)
  loops.choose('tested')
  const landed = appendedTo(w)
  await w.createSession(`loop-live-dispatch-${name}`)
  await w.accept('in-1', 'go')
  await w.until(() => w.endedRuns().length === 1, 20_000)
  return { w, landed, history: JSON.stringify(await w.modelView()) }
}
const KEPT = ['asked', 'issued', 'blocked', 'fed']
const ofCall = (landed: readonly LoopRecordEntry[], call: number) =>
  landed.filter(entry => 'call' in entry && entry.call === call && KEPT.includes(entry.kind))
const TOOL = { kind: 'tool', tool: 'Agents' }

describe('a live loop dispatches to no live loop by a name from its data (C108, AG-66)', () => {
  it('blocks the call before it goes out when the name is of a live loop, and says why', async () => {
    const { w, landed, history } = await ran('talking', 'live')
    const reason =
      'the loop talking is live, and a session a live loop dispatches cannot run a live loop'
    expect(ofCall(landed, 2)).toMatchObject([
      { kind: 'asked', target: TOOL },
      { kind: 'blocked', target: TOOL, by: 'live-loop', reason },
      {
        kind: 'fed',
        answer: { kind: 'inline', value: { ok: false, blocked: 'live-loop', text: reason } },
      },
    ])
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(history).toContain('outcome: blocked')
  })

  it('lets the call go out when the name is of a loop that is not live', async () => {
    const { w, landed, history } = await ran('plain', 'plain')
    expect(ofCall(landed, 2).map(entry => entry.kind)).toEqual(['asked', 'issued', 'fed'])
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(history).toContain('outcome: report')
  })
})
