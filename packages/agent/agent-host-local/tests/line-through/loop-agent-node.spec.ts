// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData, LoopRecordEntry } from '@omne-harness/agent-contract'
import {
  decodeToolOperationId,
  encodeToolOperationRef,
  resolveToolInvocationRef,
  type ToolState,
} from '@omne-harness/tool-contract'
import { appendedTo, openLoop } from './loop-world.ts'
import { evidenceOf, replyText, type ToolStep, type W2World } from './w2-world.ts'
import { ok, TENANT } from './world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

/** The two nodes that hand work on: each is one call of a tool, and differs in the tool, its request and the name of its good end. */
const NODES = [
  {
    kind: 'agent',
    spec: 'C208',
    done: 'report',
    tool: 'Agents',
    asking: (work: string) => ({ kind: 'agent', agent: "'helper'", instruction: work }),
    request: {
      command: 'dispatch',
      intent: 'delegate to helper',
      params: { mode: 'delegate', agent: 'helper', instruction: 'sum it up' },
    },
  },
  {
    kind: 'workflow',
    spec: 'C309',
    done: 'result',
    tool: 'DynamicWorkflow',
    asking: (work: string) => ({ kind: 'workflow', name: "'triage'", input: work }),
    request: {
      command: 'run',
      intent: 'run workflow triage',
      params: { name: 'triage', input: 'sum it up' },
    },
  },
] as const
type Node = (typeof NODES)[number]

const endsOf = ({ done }: Node) => [done, 'failed', 'withdrawn', 'blocked']
const finish = { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } }
const single = (node: Node) =>
  ({
    start: 'take',
    vars: { out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'ask' } } },
      ask: {
        ...node.asking("'sum it up'"),
        exits: Object.fromEntries(
          endsOf(node).map(end => [end, { to: 'end', set: { out: `'outcome: ${end}'` } }]),
        ),
      },
      end: finish,
    },
  }) as LoopData
const racing = (node: Node) =>
  ({
    start: 'take',
    vars: { out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'fan' } } },
      fan: {
        kind: 'map',
        over: "['a', 'b']",
        join: 'first',
        body: {
          start: 'ask',
          nodes: {
            ask: {
              ...node.asking("'do ' + item"),
              exits: Object.fromEntries(endsOf(node).map(end => [end, { to: 'back' }])),
            },
            back: { kind: 'return' },
          },
        },
        exits: {
          won: { to: 'end', set: { out: "'won'" } },
          none: { to: 'end', set: { out: "'none'" } },
        },
      },
      end: finish,
    },
  }) as LoopData

type Given = NonNullable<Parameters<typeof openLoop>[2]>
async function ran(
  graph: LoopData,
  given: Partial<Given>,
  name: string,
  prepare: (w: W2World) => void = () => {},
) {
  const w = await openLoop(worlds, graph, {
    model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' as const }),
    ...given,
  })
  prepare(w)
  const landed = appendedTo(w)
  await w.createSession(`loop-node-${name}`)
  await w.accept('in-1', 'go')
  await w.until(() => w.endedRuns().length === 1, 20_000)
  return { w, landed, history: JSON.stringify(await w.modelView()) }
}
const KEPT = ['asked', 'issued', 'blocked', 'withdrawing', 'fed']
const ofCall = (landed: readonly LoopRecordEntry[], call: number) =>
  landed.filter(entry => 'call' in entry && entry.call === call && KEPT.includes(entry.kind))

describe.each(NODES)('the $kind node ($spec)', node => {
  const TOOL = { kind: 'tool', tool: node.tool }

  it('records one call of its tool that hands the work on, and leaves by its good end when the call ends well, by failed when it fails', async () => {
    const reported = await ran(
      single(node),
      { tool: () => ({ content: [replyText('r', 'the report')] }) },
      `${node.kind}-done`,
    )
    expect(reported.w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(ofCall(reported.landed, 2)).toMatchObject([
      { kind: 'asked', target: TOOL, request: { name: node.tool, arguments: node.request } },
      { kind: 'issued', target: TOOL },
      { kind: 'fed' },
    ])
    expect(reported.history).toContain(`outcome: ${node.done}`)
    const terminal = { kind: 'failed', cause: 'executor', diagnostic: 'no report' }
    const failing = (): ToolStep => ({ content: [], terminal: terminal as never })
    const failed = await ran(single(node), { tool: failing }, `${node.kind}-failed`)
    expect(failed.history).toContain('outcome: failed')
  })

  it('is blocked when the action it is judged as is not let through: nothing is issued', async () => {
    const describe = async () => ({ ok: { kind: 'answered' as const, text: 'not for this loop' } })
    const { w, landed, history } = await ran(
      single(node),
      { toolRequests: { describe } },
      `${node.kind}-blocked`,
    )
    expect(ofCall(landed, 2)).toMatchObject([
      { kind: 'asked', target: TOOL },
      { kind: 'blocked', target: TOOL, by: 'tool-requests', reason: 'not for this loop' },
      { kind: 'fed', answer: { kind: 'inline', value: { ok: false, blocked: 'tool-requests' } } },
    ])
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(history).toContain('outcome: blocked')
  })

  it('leaves by withdrawn when its call was withdrawn', async () => {
    const withdrawn = {
      kind: 'interrupted',
      cause: { kind: 'control', operation: 'top_w2_withdraw', withdrawn: true },
    }
    const tool = (): ToolStep => ({ content: [], terminal: withdrawn as never })
    const { history } = await ran(single(node), { tool }, `${node.kind}-withdrawn`)
    expect(history).toContain('outcome: withdrawn')
  })

  it('withdraws the call of a loser of a first-wins map wherever it runs; the map leaves once the loser has its outcome', async () => {
    let release = () => {}
    const held = new Promise<void>(resolve => (release = resolve))
    const told: unknown[] = []
    const withdrawn = {
      kind: 'interrupted',
      cause: { kind: 'control', operation: 'top_w2_withdraw', withdrawn: true },
    }
    const tool = (index: number): ToolStep =>
      index === 0
        ? { content: [replyText('first', 'first report')], delayMs: 300 }
        : { content: [], hold: held, terminal: withdrawn as never }
    const prepare = (w: W2World) =>
      w.tools.commands.control.always(async input => {
        told.push(input.intent)
        release()
        const parts = ok(resolveToolInvocationRef(input.reference, TENANT))
        const operation = ok(decodeToolOperationId('top_w2_withdraw'))
        return {
          kind: 'committed',
          operation: ok(encodeToolOperationRef({ ...parts, operation })),
          receipt: {
            operation,
            state: {} as ToolState,
            progress: { kind: 'accepted', evidence: evidenceOf('w2/tool/withdraw') },
          },
        }
      })
    const { w, landed, history } = await ran(racing(node), { tool }, `${node.kind}-race`, prepare)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(history).toContain('won')
    const withdrawing = landed.flatMap(entry => (entry.kind === 'withdrawing' ? [entry] : []))
    expect(withdrawing).toHaveLength(1)
    const { call, of } = withdrawing[0]!
    expect(told).toEqual([{ kind: 'withdraw', reach: 'all' }])
    expect(ofCall(landed, of).map(entry => entry.kind)).toEqual(['asked', 'issued', 'fed'])
    expect(ofCall(landed, call)).toEqual([
      { kind: 'withdrawing', call, of },
      { kind: 'fed', call, answer: { kind: 'inline', value: { withdrawn: of } } },
    ])
  })
})
