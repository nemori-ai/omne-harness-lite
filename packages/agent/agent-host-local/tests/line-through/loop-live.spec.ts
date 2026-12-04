// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData, LoopNamedCalls } from '@omne-harness/agent-contract'
import { testEvidence, testModelRequest } from '@omne-harness/agent/testing'
import type { LiveModelRequest } from '@omne-harness/model-contract'
import { liveDouble } from './live-double.ts'
import { cancelRun, loopJournal, openLoop } from './loop-world.ts'
import { ok } from './world.ts'
import type { W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const LIVE = 'test.live-call'
const head = testModelRequest()
const LIVE_REQUEST: LiveModelRequest = {
  kind: 'live',
  profile: head.profile,
  suppliers: head.suppliers,
  fallback: head.fallback,
  retryPolicy: head.retryPolicy,
  source: head.source,
  input: ['text', 'voice'],
  instructions: 'be brief',
  history: [],
  voice: null,
  media: { via: 'link', audio: 'pcm16' },
}
const named: LoopNamedCalls<unknown> = {
  gate: call => ({ name: 'Models', arguments: { command: call.command, params: call.fields } }),
  form: async () => ({
    ok: { kind: 'formed', request: LIVE_REQUEST, fixed: testEvidence('live-request') },
  }),
  read: () => ({ ok: true, text: '', limit: false }),
}

type Step = readonly [string, Readonly<Record<string, LoopData>>, readonly string[]]
const OPEN: Step = [
  'open',
  { kind: 'live_open', model: "'v-1'", instructions: "'be brief'" },
  ['opened', 'failed', 'blocked'],
]
const SAY: Step = [
  'say',
  { kind: 'live_say', call: 'call', use: 'speak', content: "'hi'" },
  ['taken', 'seen', 'refused', 'unavailable'],
]
const BYE: Step = [
  'bye',
  { kind: 'live_end', call: 'call' },
  ['requested', 'settled', 'unavailable'],
]

/** Takes the input, runs the steps writing down each outcome, and takes what comes back before it ends. */
function chain(...steps: readonly Step[]): LoopData {
  const nodes: Record<string, LoopData> = {
    take: { kind: 'take', exits: { taken: { to: steps[0]?.[0] ?? 'end' } } },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'drain', back: 'budget' } } },
    drain: { kind: 'take', exits: { taken: { to: 'end', set: { out: "out + ' heard'" } } } },
  }
  steps.forEach(([name, node, outcomes], at) => {
    const to = steps[at + 1]?.[0] ?? 'end'
    const exit = (outcome: string) => {
      const out = `out + ' ${outcome}'`
      return { to, set: outcome === 'opened' ? { call: 'answer.call', out } : { out } }
    }
    nodes[name] = { ...node, exits: Object.fromEntries(outcomes.map(o => [o, exit(o)])) }
  })
  return { start: 'take', vars: { call: '', out: '' }, nodes }
}

async function ran(
  graph: LoopData,
  double: ReturnType<typeof liveDouble>,
  name: string,
  assembled = true,
) {
  const w = await openLoop(worlds, graph, {
    model: admission => ({ parts: [], reason: 'stop' as const, hold: double.hold(admission.call) }),
    namedCalls: named,
    wrapModels: double.wrapModels,
    wrapModelReceiver: double.wrapModelReceiver,
    ...(assembled ? { liveCalls: double.liveCalls } : {}),
  })
  await w.createSession(`loop-live-${name}`)
  await w.accept('in-1', 'go')
  return w
}
const reply = async (w: W2World) => JSON.stringify(await w.modelView())

/** What the call said, input by input, in the order the open execution took them: read from its record. */
async function heard(w: W2World): Promise<unknown[]> {
  const read = ok(
    await loopJournal(w).loadLoop({ ...w.agentAccess, execution: await w.execution() }),
  )
  return read.entries.flatMap(entry => {
    if (entry.kind !== 'fed' || entry.answer.kind !== 'inline') return []
    const { value } = entry.answer
    const inputs =
      typeof value === 'object' && value !== null && 'inputs' in value ? value.inputs : null
    return Array.isArray(inputs)
      ? inputs.flatMap(item => (item?.live === undefined ? [] : [item.live]))
      : []
  })
}

const AT = '2026-12-04T00:00:00.000Z'
const FRAMES = [
  { seq: 1, at: AT, event: { t: 'started', expiresAt: null } },
  {
    seq: 2,
    at: AT,
    event: { t: 'transcript', who: 'caller', startMs: 0, endMs: 400, text: 'hello' },
  },
  { gap: { from: 3, to: 4 } },
  { seq: 5, at: AT, event: { t: 'asleep', on: true } },
] as const

/** Opens a call, waits for an input the call brings, then asks the call to end. */
const waiting: LoopData = {
  start: 'take',
  vars: { call: '', out: '' },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'open' } } },
    open: {
      ...OPEN[1],
      exits: {
        opened: { to: 'wait', set: { call: 'answer.call', out: "out + ' opened'" } },
        failed: { to: 'end' },
        blocked: { to: 'end' },
      },
    },
    wait: {
      kind: 'take',
      wait: [LIVE],
      exits: {
        taken: { to: 'bye', set: { out: "out + ' heard'" } },
        unreachable: { to: 'bye', set: { out: "out + ' unreachable'" } },
      },
    },
    bye: {
      ...BYE[1],
      exits: Object.fromEntries(BYE[2].map(o => [o, { to: 'end', set: { out: `out + ' ${o}'` } }])),
    },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'wait', back: 'budget' } } },
  },
}

/** Opens a call and keeps taking what it brings until nothing more of it can come. */
const listening: LoopData = {
  start: 'take',
  vars: { call: '' },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'open' } } },
    open: {
      ...OPEN[1],
      exits: {
        opened: { to: 'wait', set: { call: 'answer.call' } },
        failed: { to: 'end' },
        blocked: { to: 'end' },
      },
    },
    wait: {
      kind: 'take',
      wait: [LIVE],
      exits: { taken: { to: 'wait', back: 'budget' }, unreachable: { to: 'end' } },
    },
    end: { kind: 'finish', reply: "'done'", exits: { vetoed: { to: 'wait', back: 'budget' } } },
  },
}

describe('the nodes of a live call, on a held call (C216)', () => {
  it('opens a call, says into it and asks it to end; the execution waits for the call to end before it does', async () => {
    const double = liveDouble()
    const w = await ran(chain(OPEN, SAY, BYE), double, 'open')
    await w.until(() => double.calls()[0]?.phase === 'closing', 30_000)
    expect(w.endedRuns()).toHaveLength(0)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain('opened taken requested heard')
  })

  it('refuses to say into a call not open yet, and cannot end it yet', async () => {
    const double = liveDouble({ opens: false })
    const w = await ran(chain(OPEN, SAY, BYE), double, 'connecting')
    await w.until(() => double.calls().length === 1, 30_000)
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(w.endedRuns()).toHaveLength(0)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain('opened refused unavailable')
  })

  it('hands the end of the call back as an input once it settles; ended then, the call answers settled', async () => {
    const double = liveDouble()
    const w = await ran(waiting, double, 'settled')
    await w.until(() => double.calls().length === 1, 30_000)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain('opened heard settled')
  })

  it('stops the open call when the Run is cancelled, and ends the execution only once the call has', async () => {
    const double = liveDouble()
    const w = await ran(waiting, double, 'cancel')
    await w.until(() => double.calls()[0]?.phase === 'open', 30_000)
    await new Promise(resolve => setTimeout(resolve, 300))
    await cancelRun(w, 'cancel-live')
    await w.until(() => double.calls()[0]?.cancelled === true, 30_000)
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(w.endedRuns()).toHaveLength(0)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it('takes the events of the call and a gap among them in order, each input with what the call said', async () => {
    const double = liveDouble()
    const w = await ran(listening, double, 'frames')
    await w.until(() => double.calls().length === 1, 30_000)
    expect(await double.frames(0, FRAMES)).toMatchObject({ ok: expect.anything() })
    await w.until(async () => (await heard(w)).length === 4, 30_000)
    const call = expect.any(String)
    expect(await heard(w)).toMatchObject([
      { call, seq: 1, at: AT, event: { t: 'started' } },
      { call, seq: 2, event: { t: 'transcript', text: 'hello' } },
      { call, gap: { from: 3, to: 4 } },
      { call, seq: 5, event: { t: 'asleep', on: true } },
    ])
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it('answers unavailable to say and to end when no live calls are assembled', async () => {
    const double = liveDouble()
    const w = await ran(chain(OPEN, SAY, BYE), double, 'bare', false)
    await w.until(() => double.calls().length === 1, 30_000)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain('opened unavailable unavailable')
  })
})
