// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData, LoopRecordEntry } from '@omne-harness/agent-contract'
import { testAdoption, testEvidence } from '@omne-harness/agent/testing'
import { appendedTo, openLoop } from './loop-world.ts'
import { replyText, type ToolStep, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const ENDS = ['selected', 'refused', 'blocked', 'unavailable', 'unknown']
const finish = { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } }

/** Takes the input, selects the loop its data names, and on selected goes on to one more tool call of its own graph. */
const selecting = (chosen: string | null) =>
  ({
    start: 'take',
    vars: { chosen, out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'pick' } } },
      pick: {
        kind: 'select_loop',
        loop: 'chosen',
        exits: Object.fromEntries(
          ENDS.map(end => [
            end,
            {
              to: end === 'selected' ? 'note' : 'end',
              set: { out: `'outcome: ${end}: ' + answer.text` },
            },
          ]),
        ),
      },
      note: {
        kind: 'tool',
        name: "'Notes'",
        arguments: "{'n': 1}",
        exits: Object.fromEntries(['result', 'failed', 'blocked'].map(end => [end, { to: 'end' }])),
      },
      end: finish,
    },
  }) as LoopData

type Tree = Readonly<Record<string, unknown>>
const string = (value: string | null) =>
  value === null ? { kind: 'null' } : { kind: 'string', value }
const said = (data: Readonly<Record<string, string | null>>) => ({
  kind: 'json',
  contract: testAdoption('loops-change'),
  schema: { id: 'loops.change', revision: '1', digest: 'sha256:change' },
  value: {
    kind: 'object',
    entries: Object.entries(data).map(([key, value]) => ({ key, value: string(value) })),
  },
})

/** The tool Loops as the test holds it: what each call asked, and what it answers. */
function loopsDouble(answer: Readonly<Record<string, string | null>>, text: string) {
  const asked: unknown[] = []
  const notes: unknown[] = []
  const tool = (index: number, request: { arguments: { effective: string } }): ToolStep => {
    const args = JSON.parse(request.arguments.effective) as Tree
    if (args['command'] === undefined) {
      notes.push(args)
      return { content: [replyText(`n-${index}`, 'noted')] }
    }
    asked.push(args)
    return { content: [replyText(`l-${index}`, text)], data: said(answer) as never }
  }
  return { asked, notes, tool: tool as never }
}

async function ran(
  chosen: string | null,
  double: ReturnType<typeof loopsDouble>,
  name: string,
  prepare: (w: W2World) => void = () => {},
) {
  const w = await openLoop(worlds, selecting(chosen), {
    model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' as const }),
    tool: double.tool,
  })
  prepare(w)
  const landed = appendedTo(w)
  await w.createSession(`loop-select-${name}`)
  await w.accept('in-1', 'go')
  await w.until(() => w.endedRuns().length === 1, 20_000)
  return { w, landed, history: JSON.stringify(await w.modelView()) }
}
const KEPT = ['asked', 'issued', 'blocked', 'fed']
const ofCall = (landed: readonly LoopRecordEntry[], call: number) =>
  landed.filter(entry => 'call' in entry && entry.call === call && KEPT.includes(entry.kind))
const LOOPS = { kind: 'tool', tool: 'Loops' }

describe('the select_loop node (C107)', () => {
  it('calls Loops use once when let through, leaves by selected, and goes on on the graph it runs', async () => {
    const double = loopsDouble(
      { outcome: 'selected', loop: 'planner' },
      'done Loops use loop=planner',
    )
    const { w, landed, history } = await ran('planner', double, 'selected')
    expect(double.asked).toEqual([{ command: 'use', params: { name: 'planner' } }])
    expect(ofCall(landed, 2).map(entry => entry.kind)).toEqual(['asked', 'issued', 'fed'])
    expect(ofCall(landed, 2)[0]).toMatchObject({
      target: LOOPS,
      request: { name: 'Loops', arguments: { command: 'use', params: { name: 'planner' } } },
    })
    expect(double.notes).toEqual([{ n: 1 }])
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(history).toContain('outcome: selected')
  })

  it('calls Loops clear when the name is null', async () => {
    const double = loopsDouble({ outcome: 'cleared', loop: null }, 'done Loops clear changed=true')
    const { history } = await ran(null, double, 'cleared')
    expect(double.asked).toEqual([{ command: 'clear', params: {} }])
    expect(history).toContain('outcome: selected')
  })

  it('is blocked when admission denies the change: Loops is not called', async () => {
    const double = loopsDouble({ outcome: 'selected', loop: 'planner' }, 'never')
    const judged: unknown[] = []
    const { landed, history } = await ran('planner', double, 'blocked', w =>
      w.admission.always(async input => {
        judged.push(input.action)
        const evidence = testEvidence('admission/deny')
        return { ok: { kind: 'deny', category: 'rule', reason: 'not this loop', evidence } }
      }),
    )
    expect(judged).toHaveLength(1)
    expect(ofCall(landed, 2)).toMatchObject([
      { kind: 'asked', target: LOOPS },
      { kind: 'blocked', target: LOOPS, by: 'admission', reason: 'not this loop' },
      { kind: 'fed' },
    ])
    expect(double.asked).toEqual([])
    expect(double.notes).toEqual([])
    expect(history).toContain('outcome: blocked')
  })

  it('leaves by refused when Loops refuses, and the answer says why', async () => {
    const why = 'refused reason=no loop definition named planner for this user'
    const double = loopsDouble({ outcome: 'refused', loop: 'planner', detail: 'unknown-name' }, why)
    const { history } = await ran('planner', double, 'refused')
    expect(double.asked).toHaveLength(1)
    expect(history).toContain(`outcome: refused: ${why}`)
  })
})
