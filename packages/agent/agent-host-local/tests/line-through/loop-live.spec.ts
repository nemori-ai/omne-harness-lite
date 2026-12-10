// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal, LoopData } from '@omne-harness/agent-contract'
import type { ModelFailure, ModelLiveCalls, ModelOperationId } from '@omne-harness/model-contract'
import { LIVE_NAMED, liveDouble } from './live-double.ts'
import { cancelRun, loopJournal, openLoop } from './loop-world.ts'
import { ok } from './world.ts'
import type { W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const LIVE = 'test.live-call'
const TRACE = 'test.live-trace'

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
    namedCalls: LIVE_NAMED,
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
  { seq: 6, at: AT, event: { t: 'delegation', id: 'd-1', offsetMs: 900 } },
  {
    seq: 7,
    at: AT,
    event: { t: 'command', id: 'mop_said-1' as ModelOperationId, outcome: 'accepted' },
  },
] as const

/** Opens a call, then says and ends as many times as asked, writing down each answer whole. */
function answering(says: number, ends: number): LoopData {
  const nodes: Record<string, LoopData> = {
    take: { kind: 'take', exits: { taken: { to: 'open' } } },
    open: {
      ...OPEN[1],
      exits: {
        opened: { to: says > 0 ? 'say-0' : 'bye-0', set: { call: 'answer.call' } },
        failed: { to: 'end' },
        blocked: { to: 'end' },
      },
    },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'drain', back: 'budget' } } },
    drain: { kind: 'take', exits: { taken: { to: 'end' } } },
  }
  const order = [
    ...Array.from({ length: says }, (_, at) => [`say-${at}`, SAY] as const),
    ...Array.from({ length: ends }, (_, at) => [`bye-${at}`, BYE] as const),
  ]
  order.forEach(([name, [, node, outcomes]], at) => {
    const leave = { to: order[at + 1]?.[0] ?? 'end', set: { out: "out + ' ' + json(answer)" } }
    nodes[name] = { ...node, exits: Object.fromEntries(outcomes.map(o => [o, leave])) }
  })
  return { start: 'take', vars: { call: '', out: '' }, nodes }
}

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

/** Opens a call and keeps taking what it brings, of either of its sources, until nothing more of it can come. */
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
      wait: [LIVE, TRACE],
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
    // The end of the call is an input like any other: taken here when it is in before this end, else by the next Run.
    expect(await reply(w)).toContain('opened taken requested')
  })

  it('asks the call still open to end when the loop reaches its end, and ends the execution once the call has', async () => {
    const double = liveDouble()
    const w = await ran(chain(OPEN), double, 'finish-open')
    await w.until(() => double.calls()[0]?.phase === 'closing', 30_000)
    expect(w.endedRuns()).toHaveLength(0)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain(' opened')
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
    await w.until(async () => (await heard(w)).length === 6, 30_000)
    const call = expect.any(String)
    expect(await heard(w)).toMatchObject([
      { call, seq: 1, at: AT, event: { t: 'started' } },
      { call, seq: 2, event: { t: 'transcript', text: 'hello' } },
      { call, gap: { from: 3, to: 4 } },
      { call, seq: 5, event: { t: 'asleep', on: true } },
      { call, seq: 6, event: { t: 'delegation', id: 'd-1' } },
      { call, seq: 7, event: { t: 'command', id: 'mop_said-1', outcome: 'accepted' } },
    ])
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
  })

  it('answers unavailable to say and to end when no live calls are assembled', async () => {
    const double = liveDouble()
    const w = await ran(answering(1, 1), double, 'bare', false)
    await w.until(() => double.calls().length === 1, 30_000)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    const none = JSON.stringify({ unavailable: 'no live calls are assembled' })
    expect(await reply(w)).toContain(JSON.stringify(`${none} ${none}`).slice(1, -1))
  })

  it('feeds opened and its end in one go when the call ended before its opening was fed, and goes on', async () => {
    const lost = {
      cause: 'runtime-lost' as const,
      diagnostic: 'the live body was lost',
      upstreamStatus: null,
    }
    for (const [name, fault] of [
      ['done', undefined],
      ['lost', lost],
    ] as const) {
      const double = liveDouble()
      let ended = false
      const w = await openLoop(worlds, chain(OPEN), {
        model: () => ({
          parts: [],
          reason: 'stop' as const,
          ...(fault === undefined ? {} : { fault }),
        }),
        namedCalls: LIVE_NAMED,
        wrapModels: double.wrapModels,
        wrapModelReceiver: receiver => {
          const given = double.wrapModelReceiver(receiver)
          return {
            ...given,
            push: async input => {
              const answer = await given.push(input)
              if (input.delivery.kind !== 'live' && 'ok' in answer) ended = true
              return answer
            },
          }
        },
        liveCalls: double.liveCalls,
      })
      const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
      const append = journal.appendLoop.bind(journal)
      journal.appendLoop = async input => {
        const onlyOpened =
          input.append.some(
            entry => entry.kind === 'fed' && JSON.stringify(entry.answer).includes('"call"'),
          ) && !input.append.some(entry => entry.kind === 'live-ended')
        return onlyOpened && !ended ? ({ failure: { kind: 'changed' } } as never) : append(input)
      }
      await w.createSession(`loop-live-early-${name}`)
      await w.accept('in-1', 'go')
      await w.until(() => w.endedRuns().length === 1, 30_000)
      expect(await reply(w)).toContain(fault === undefined ? ' opened' : ' failed')
    }
  })

  it('leaves by failed when no live request can be formed, and by blocked when the judgment does not let it through; no call is opened', async () => {
    const formless = liveDouble()
    const refused = { kind: 'refused' as const, text: 'm-1 is not a live model.' }
    const named = { ...LIVE_NAMED, form: async () => ({ ok: refused }) }
    const w = await openLoop(worlds, chain(OPEN), {
      model: () => ({ parts: [], reason: 'stop' as const }),
      namedCalls: named,
      liveCalls: formless.liveCalls,
    })
    await w.createSession('loop-live-formless')
    await w.accept('in-1', 'go')
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain(' failed')
    expect(formless.calls()).toEqual([])

    const judged = liveDouble()
    const describe = async () => ({ ok: { kind: 'answered' as const, text: 'not for this loop' } })
    const v = await openLoop(worlds, chain(OPEN), {
      model: () => ({ parts: [], reason: 'stop' as const }),
      namedCalls: LIVE_NAMED,
      liveCalls: judged.liveCalls,
      toolRequests: { describe },
    })
    await v.createSession('loop-live-judged')
    await v.accept('in-1', 'go')
    await v.until(() => v.endedRuns().length === 1, 30_000)
    expect(await reply(v)).toContain(' blocked')
    expect(judged.calls()).toEqual([])
  })

  it('asks Model again under the same identity when its record did not take what was said: known again as seen, sent once', async () => {
    const double = liveDouble()
    const w = await ran(chain(OPEN, SAY, BYE), double, 'seen')
    const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
    const append = journal.appendLoop.bind(journal)
    let turnedAway = false
    journal.appendLoop = async input => {
      const says = input.append.some(
        entry =>
          entry.kind === 'asked' && entry.target.kind === 'live' && entry.target.act === 'say',
      )
      if (!says || turnedAway) return append(input)
      turnedAway = true
      return { failure: { kind: 'changed' } } as never
    }
    await w.until(() => turnedAway && double.calls()[0]?.said.length === 1, 30_000)
    await double.frames(0, [{ seq: 1, at: AT, event: { t: 'started', expiresAt: null } }])
    await w.until(() => double.calls()[0]?.phase === 'closing', 30_000)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain('opened seen requested')
    expect(double.calls()[0]?.said).toHaveLength(1)
  })

  it("answers what Model refuses a say or an end with as that node's outcome, the reason with it", async () => {
    const double = liveDouble()
    const says: ModelFailure[] = [
      { kind: 'invalid', field: 'phase', reason: 'closing' },
      { kind: 'invalid', field: 'content', reason: 'modality' },
      { kind: 'invalid', field: 'call', reason: 'not-found' },
      { kind: 'denied', action: 'live' },
      { kind: 'unavailable', dependency: 'live-call', diagnostic: 'not-in-this-process' },
      { kind: 'not-settled' },
    ]
    const ends: ModelFailure[] = [
      { kind: 'invalid', field: 'phase', reason: 'not-open' },
      { kind: 'invalid', field: 'call', reason: 'not-found' },
      { kind: 'denied', action: 'live' },
      { kind: 'unavailable', dependency: 'live-call', diagnostic: 'not-in-this-process' },
    ]
    const queued = { says: [...says], ends: [...ends] }
    const liveCalls: ModelLiveCalls<unknown> = {
      ...double.liveCalls,
      command: async input => {
        const next = queued.says.shift()
        return next === undefined ? double.liveCalls.command(input) : { failure: next }
      },
      end: async input => {
        const next = queued.ends.shift()
        return next === undefined ? double.liveCalls.end(input) : { failure: next }
      },
    }
    const w = await openLoop(worlds, answering(says.length, ends.length), {
      model: admission => ({
        parts: [],
        reason: 'stop' as const,
        hold: double.hold(admission.call),
      }),
      namedCalls: LIVE_NAMED,
      wrapModels: double.wrapModels,
      wrapModelReceiver: double.wrapModelReceiver,
      liveCalls,
    })
    await w.createSession('loop-live-refusals')
    await w.accept('in-1', 'go')
    await w.until(() => double.calls()[0]?.phase === 'closing', 30_000)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    const written = [
      { refused: 'closing' },
      { refused: 'modality' },
      { refused: 'not-found' },
      { refused: 'not-found' },
      { unavailable: 'not-in-this-process' },
      { unavailable: 'not-settled' },
      { unavailable: 'not-open' },
      { unavailable: 'not-found' },
      { unavailable: 'not-found' },
      { unavailable: 'not-in-this-process' },
    ]
    const text = written.map(answer => JSON.stringify(answer)).join(' ')
    expect(await reply(w)).toContain(JSON.stringify(text).slice(1, -1))
  })

  it('takes a call whose live body was lost as ended failed, its last input', async () => {
    const double = liveDouble()
    const fault = {
      cause: 'runtime-lost' as const,
      diagnostic: 'the live body was lost',
      upstreamStatus: null,
    }
    const w = await openLoop(worlds, waiting, {
      model: admission => ({
        parts: [],
        reason: 'stop' as const,
        hold: double.hold(admission.call),
        fault,
      }),
      namedCalls: LIVE_NAMED,
      wrapModels: double.wrapModels,
      wrapModelReceiver: double.wrapModelReceiver,
      liveCalls: double.liveCalls,
    })
    await w.createSession('loop-live-lost')
    await w.accept('in-1', 'go')
    await w.until(() => double.calls().length === 1, 30_000)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain('opened heard settled')
    expect(await reply(w)).toContain('it failed')
    expect(await reply(w)).toContain('runtime-lost')
  })

  it('dispatches live_decide without waiting, wakes a take on decided from live-call, and leaves LiveFold empty of it', async () => {
    const deciding: LoopData = {
      start: 'take',
      vars: { call: '', out: '' },
      nodes: {
        take: { kind: 'take', exits: { taken: { to: 'open' } } },
        open: {
          ...OPEN[1],
          exits: {
            opened: { to: 'decide', set: { call: 'answer.call', out: "out + 'opened'" } },
            failed: { to: 'end' },
            blocked: { to: 'end' },
          },
        },
        decide: {
          kind: 'live_decide',
          call: 'call',
          state: "'bye then'",
          questions: "{'closes': {'type': 'noul', 'instructions': 'Did they close?'}}",
          tag: "'win-1'",
          at: "{'startMs': 100, 'endMs': 420}",
          exits: {
            taken: { to: 'wait', set: { out: "out + ' taken'" } },
            seen: { to: 'end' },
            refused: { to: 'end' },
            unavailable: { to: 'end' },
          },
        },
        wait: {
          kind: 'take',
          wait: [LIVE],
          exits: {
            taken: {
              to: 'bye',
              set: {
                out: "out + ' ' + answer.inputs[0].live.event.tag + ':' + string(answer.inputs[0].live.event.answers.closes.noul)",
              },
            },
            unreachable: { to: 'bye' },
          },
        },
        bye: {
          ...BYE[1],
          exits: Object.fromEntries(
            BYE[2].map(o => [o, { to: 'end', set: { out: `out + ' ${o}'` } }]),
          ),
        },
        end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'wait', back: 'budget' } } },
      },
    }
    const double = liveDouble()
    const w = await ran(deciding, double, 'live-decide')
    await w.until(() => double.calls()[0]?.decided.length === 1, 30_000)
    expect(double.calls()[0]?.decided).toEqual([
      {
        ask: {
          state: 'bye then',
          questions: { closes: { type: 'noul', instructions: 'Did they close?' } },
        },
        tag: 'win-1',
        at: { startMs: 100, endMs: 420 },
      },
    ])
    await double.frames(0, [
      {
        seq: 1,
        at: AT,
        event: {
          t: 'decided',
          id: 'mop_decide-1' as ModelOperationId,
          tag: 'win-1',
          answers: { closes: { type: 'noul', noul: 0.96 } },
          startMs: 100,
          endMs: 420,
        },
      },
    ])
    await w.until(() => double.calls()[0]?.phase === 'closing', 30_000)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    const view = await reply(w)
    expect(view).toContain('opened taken win-1:0.96 requested')
    expect(view).not.toContain('frames 1-')
  })
})
