import { pathToFileURL } from 'node:url'
import { loadRound, factsOf as simFacts, gzLines, ROUNDS } from './sim.mjs'
import shipped from './candidates/shipped-r08-ablated.mjs'
import { WARM_DECIDE_RTT_MS } from './candidates/r08-frugal-hybrid-state-machine.mjs'

const [tree, ...asked] = process.argv.slice(2)
if (!tree) throw new Error('usage: node bench/replay.mjs <checkout> [set names…]')
const names = asked.length > 0 ? asked : Object.keys(ROUNDS)
const dist = path => import(pathToFileURL(`${tree}/${path}`).href)
const { transcriptSegments, CALLER_SILENCE_MS, CALLER_MARKED_SILENCE_MS } = await dist(
  'packages/model/pi-ai-transport/dist/live/segments.js',
)
const { factsOf: wireFacts, deltaIdOf } = await dist(
  'packages/model/pi-ai-transport/dist/live/wire.js',
)
const { LIVE_LOOP } = await dist('packages/agent/agent/dist/official-loop/index.js')
const { start, step } = await dist('packages/agent/agent/dist/graph-engine/index.js')
const { LOOP_DEFINITION_CATALOG, evaluateLoopExpression, parseLoopGraph } = await dist(
  'packages/agent/agent-contract/dist/index.js',
)
const { judgeDecisionAsk } = await dist('packages/model/model-contract/dist/index.js')

const SIDE = new Map()
for (const r of gzLines('side/model-lets-go.jsonl.gz')) {
  if (r.error !== undefined || r.answers.lets_go === undefined) continue
  if (!SIDE.has(r.call)) SIDE.set(r.call, new Map())
  SIDE.get(r.call).set(r.lastId, { ...SIDE.get(r.call).get(r.lastId), lets_go: r.answers.lets_go })
}
for (const r of gzLines('side/model-offers-close.jsonl.gz')) {
  if (r.error !== undefined || r.answers.done === undefined) continue
  if (!SIDE.has(r.call)) SIDE.set(r.call, new Map())
  SIDE.get(r.call).set(r.lastId, { ...SIDE.get(r.call).get(r.lastId), done: r.answers.done })
}

const EXCHANGE_BY_SPAN = new Map()
const EXCHANGE_SETS = new Set()
for (const r of gzLines('side/r08-exchange-judge.jsonl.gz')) {
  EXCHANGE_SETS.add(r.call.split(':')[0])
  EXCHANGE_BY_SPAN.set(`${r.call}|${r.callerStartMs}|${r.modelEndMs}`, r)
}

const rawGraph = LIVE_LOOP.definition.graph
const parsedOutcome = parseLoopGraph(rawGraph, LOOP_DEFINITION_CATALOG)
if (!('ok' in parsedOutcome)) {
  throw new Error(`LIVE_LOOP failed parseLoopGraph: ${JSON.stringify(parsedOutcome.failure)}`)
}
const parsedGraph = parsedOutcome.ok
const asks = evaluateLoopExpression(rawGraph.nodes.open.asks, {}).ok
/** How long giving a batch to the session takes: each batch is given before it is weighed. */
const RELAY_MS = Number(process.env.RELAY_MS ?? 0)
const BUDGET = { transitions: 100_000 }
const ACCOUNTING = { place: 'live.replay.invalid', costUnit: 'USD' }

function product(run, hasCompanion) {
  let now = 0
  let made = 0
  const due = new Map()
  const timer = (ms, fire) => {
    made += 1
    const id = made
    due.set(id, { at: now + ms, fire })
    return () => due.delete(id)
  }
  const advance = to => {
    for (;;) {
      const next = [...due].filter(([, d]) => d.at <= to).sort(([, a], [, b]) => a.at - b.at)[0]
      if (next === undefined) break
      due.delete(next[0])
      now = next[1].at
      next[1].fire()
    }
    now = Math.max(now, to)
  }
  const out = []
  const segments = transcriptSegments({ emit: fact => out.push({ fact, t: now }), timer, asks })
  const firstT = new Map()
  for (const { t, e } of run.events) {
    advance(t)
    if (e.type === 'session.closed') break
    if (e.type === 'session.input_transcript.delta' && !firstT.has(e.start_ms))
      firstT.set(e.start_ms, t)
    const sideRow = SIDE.get(run.id)?.get(e.source_event_id)
    const message =
      e.type === 'decision.event' && e.event?.decision?.answers !== undefined
        ? {
            ...e,
            event: {
              ...e.event,
              decision: {
                ...e.event.decision,
                answers: [
                  ...e.event.decision.answers.map(a => ({
                    ...a,
                    name: a.name.replace(/^n_/u, ''),
                  })),
                  ...(e.event.decision.answers.some(a => a.name === 'lets_go') ||
                  sideRow?.lets_go === undefined
                    ? []
                    : [{ type: 'predicate', name: 'lets_go', probability: sideRow.lets_go }]),
                  ...(e.event.decision.answers.some(a => a.name === 'done') ||
                  sideRow?.done === undefined
                    ? []
                    : [{ type: 'predicate', name: 'done', probability: sideRow.done }]),
                ],
              },
            },
          }
        : e
    for (const fact of wireFacts(message, ACCOUNTING)) segments.take(fact, deltaIdOf(message))
  }
  advance(Number.MAX_SAFE_INTEGER)
  segments.end()

  const timeline = out
    .filter(({ fact }) => fact.kind === 'event')
    .map(({ fact, t }, index) => ({
      t,
      input: {
        id: `in_${String(index)}`,
        source: fact.event.t === 'transcript' ? 'session.live-trace' : 'session.live-call',
        text: '',
        media: [],
        live: { call: 'c-1', seq: index, event: fact.event },
      },
    }))

  let idx = 0
  let clock = 0
  const sessionQueue = []
  let serializedSplit = false
  const drainUpTo = targetT => {
    while (idx < timeline.length && timeline[idx].t <= targetT) {
      sessionQueue.push(timeline[idx].input)
      idx += 1
    }
  }

  const begun = start(parsedGraph, BUDGET)
  let state = begun.state
  const engineCalls = [...begun.calls]
  let openedLeg = false

  for (let guard = 0; engineCalls.length > 0 && guard < 100_000; guard += 1) {
    const call = engineCalls.shift()
    if (call.ask.kind !== 'node') throw new Error('unexpected withdrawal in LIVE_LOOP')
    const kind = call.ask.entry
    let reply
    if (kind === 'extend') {
      reply = ['passed', { object: call.ask.request.object ?? null }]
    } else if (kind === 'live_open') {
      reply = ['opened', { call: 'c-1' }]
    } else if (kind === 'live_relay') {
      clock += RELAY_MS
      reply = ['given', {}]
    } else if (kind === 'take') {
      const waitSources = call.ask.request.wait
      if (!openedLeg) {
        openedLeg = true
        reply = [
          'taken',
          {
            inputs: [{ id: 'leg', source: 'live.leg', text: '', media: [] }],
            progression: 'continue',
          },
        ]
      } else if (Array.isArray(waitSources)) {
        while (!sessionQueue.some(item => waitSources.includes(item.source))) {
          if (idx >= timeline.length) return null
          clock = Math.max(clock, timeline[idx].t)
          drainUpTo(clock)
        }
        const inputs = sessionQueue.splice(0)
        if (
          inputs.some(x => x.live?.event?.t === 'answer' && x.live?.event?.who === 'model') &&
          inputs.some(x => x.live?.event?.t === 'transcript' && x.live?.event?.who === 'model')
        ) {
          serializedSplit = true
        }
        reply = ['taken', { inputs, progression: 'continue' }]
      } else {
        drainUpTo(clock)
        reply = ['taken', { inputs: sessionQueue.splice(0), progression: 'continue' }]
      }
    } else if (kind === 'decide') {
      const req = call.ask.request
      const question = typeof req.name === 'string' ? req.name : 'choice'
      const checks = Object.fromEntries(
        Object.entries(req.checks ?? {}).map(([k, text]) => [
          k,
          { type: 'noul', instructions: text },
        ]),
      )
      const askPayload = {
        state: req.state,
        questions: {
          [question]: { type: 'choice', instructions: req.instructions, criteria: req.options },
          ...checks,
        },
      }
      if (judgeDecisionAsk(askPayload) === null) {
        throw new Error('judge_exchange produced invalid DecisionAsk')
      }
      if (!hasCompanion) {
        reply = ['failed', { ok: false, failed: true, text: 'no decisions model' }]
      } else {
        const vars = state.root.vars
        const active = vars.postModels.length > 0 ? vars.postModels : vars.overlapModels
        const key = `${run.id}|${vars.lastAt}|${active.at(-1).endMs}`
        const row = EXCHANGE_BY_SPAN.get(key)
        if (row === undefined) throw new Error(`missing r08 exchange row for ${key}`)
        const beforeLen = sessionQueue.length
        clock += WARM_DECIDE_RTT_MS
        drainUpTo(clock)
        if (sessionQueue.slice(beforeLen).some(x => x.source === 'session.live-call')) {
          serializedSplit = true
        }
        reply = [
          row.choice,
          {
            ok: true,
            choice: row.choice,
            probabilities: row.probabilities,
            checks: { hang_now: row.hangNow },
          },
        ]
      }
    } else if (kind === 'live_end') {
      const lastAt = state.root.vars.lastAt
      return {
        t: clock,
        startMs: lastAt,
        firstT: firstT.get(lastAt) ?? null,
        serializedSplit,
      }
    } else if (kind === 'tool') {
      reply = ['result', {}]
    } else if (kind === 'live_say') {
      reply = ['taken', {}]
    } else if (kind === 'finish' || kind === 'fail') {
      return null
    } else {
      throw new Error(`unexpected node kind in replay: ${kind}`)
    }
    const fed = step(
      parsedGraph,
      state,
      { call: call.call, outcome: reply[0], data: reply[1] },
      BUDGET,
    )
    if (!('ok' in fed)) throw new Error(`${call.place.node}: ${fed.failure.reason}`)
    if (fed.ok.state.fault !== null) throw new Error(`fault: ${fed.ok.state.fault.reason}`)
    state = fed.ok.state
    engineCalls.push(...fed.ok.calls)
  }
  throw new Error('replay exceeded engine call guard')
}

const SEG = { quietMs: 1500, gapMs: 1500, markHoldMs: 0, maxChars: 600, ...shipped.seg }
const utteranceAt = (says, t) => {
  let found = null
  for (const each of says) if (t >= each.from) found = each
  return found
}
let same = 0
let sameOutcome = 0
const later = []
let exact1ms = 0
const differ = []
let calls = 0
for (const name of names)
  for (const call of loadRound(name)) {
    calls += 1
    const hasCompanion = EXCHANGE_SETS.has(name)
    const rawNoClose = {
      ...call.run,
      events: call.run.events.filter(({ e }) => e.type !== 'session.closed'),
    }
    const sim = shipped.policy.hang(
      simFacts(rawNoClose, SEG),
      SIDE.get(call.id) ?? new Map(),
      hasCompanion ? call : null,
    )
    const real = product({ ...call.run, id: call.id }, hasCompanion)
    const simOn = sim === null ? null : (utteranceAt(call.says, sim.segment.firstT)?.id ?? null)
    const realOn =
      real === null
        ? null
        : real.firstT === null
          ? '?'
          : (utteranceAt(call.says, real.firstT)?.id ?? null)
    const within1ms = simOn === realOn && (sim === null || Math.abs(sim.t - real.t) <= 1)
    const withinSingleFlight =
      within1ms ||
      (simOn === realOn &&
        sim !== null &&
        real !== null &&
        real.serializedSplit &&
        real.t >= sim.t &&
        real.t - sim.t < 2 * WARM_DECIDE_RTT_MS)
    if (simOn === realOn) sameOutcome += 1
    if (sim !== null && real !== null && simOn === realOn) later.push(real.t - sim.t)
    if (within1ms) exact1ms += 1
    if (withinSingleFlight) same += 1
    else
      differ.push({
        call: call.id,
        sim: simOn,
        simT: sim?.t ?? null,
        product: realOn,
        productT: real?.t ?? null,
      })
  }
console.log(
  `silence ${CALLER_MARKED_SILENCE_MS}/${CALLER_SILENCE_MS} ms from the caller's last word; questions ${asks.map(a => `${a.about}/${a.name}@${a.from}`).join(' ')}`,
)
console.log(
  `product and simulator agree on ${same}/${calls} calls (${exact1ms}/${calls} within 1 ms; ${same - exact1ms} single-flight decide batch splits < ${2 * WARM_DECIDE_RTT_MS} ms)`,
)
later.sort((a, b) => a - b)
const at = share => Math.round(later[Math.floor(later.length * share)] ?? 0)
if (RELAY_MS > 0)
  console.log(
    `with ${RELAY_MS} ms to give each batch: the same outcome on ${sameOutcome}/${calls} calls, hung up later by p50 ${at(0.5)} ms, p90 ${at(0.9)} ms`,
  )
for (const d of differ.slice(0, 12)) console.log('  differs', JSON.stringify(d))
if ((RELAY_MS > 0 ? sameOutcome : same) !== calls) process.exitCode = 1
