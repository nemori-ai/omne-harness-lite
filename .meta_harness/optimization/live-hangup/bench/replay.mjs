// The product's own code on the recorded calls. Each call's raw upstream messages go through the transport's parser and
// segments (the dist of the checkout given), then through the route of the shipped live graph; the first hang-up is
// compared with the simulator's. Exits 1 when any call differs.
// usage: node bench/replay.mjs <checkout with pi-ai-transport, agent and agent-contract built> [set names…]
import { pathToFileURL } from 'node:url'
import { loadRound, factsOf as simFacts, firstHang, gzLines, ROUNDS } from './sim.mjs'

const [tree, ...asked] = process.argv.slice(2)
if (!tree) throw new Error('usage: node bench/replay.mjs <checkout> [set names…]')
const names = asked.length > 0 ? asked : Object.keys(ROUNDS)
const dist = path => import(pathToFileURL(`${tree}/${path}`).href)
const { transcriptSegments, CALLER_SILENCE_MS } = await dist(
  'packages/model/pi-ai-transport/dist/live/segments.js',
)
const { factsOf: wireFacts, deltaIdOf } = await dist(
  'packages/model/pi-ai-transport/dist/live/wire.js',
)
const { LIVE_LOOP } = await dist('packages/agent/agent/dist/official-loop/index.js')
const { evaluateLoopExpression } = await dist('packages/agent/agent-contract/dist/index.js')
const ROUND = JSON.parse(
  process.env.ROUND_RULE ??
    '{"seg":{"quietMs":1500,"callerHoldMs":0,"silenceMs":2000},"rule":{"caller":"split","tc":0.7,"tg":0.9,"gate":"reply","tm":0,"voids":true,"rescue":{"low":0.2,"tm":0.9},"replyBye":0.9,"replyQ":"lets_go"}}',
)

// The calls recorded before round 4 were not asked lets_go: the side path's answer about each sentence of the model
// stands in, on both sides of the comparison.
const SIDE = new Map()
for (const r of gzLines('side/model-lets-go.jsonl.gz')) {
  if (r.error !== undefined || r.answers.lets_go === undefined) continue
  if (!SIDE.has(r.call)) SIDE.set(r.call, new Map())
  SIDE.get(r.call).set(r.lastId, { lets_go: r.answers.lets_go })
}
const graph = LIVE_LOOP.definition.graph
const asks = evaluateLoopExpression(graph.nodes.open.asks, {}).ok
const ROUTES = graph.nodes.route.exits.evaluated
const valueOf = (source, data) => {
  const value = evaluateLoopExpression(source, data)
  if (!('ok' in value)) throw new Error(`${source}: ${JSON.stringify(value)}`)
  return value.ok
}
const START = { ...graph.vars, call: 'c-1', back: 's-1', known: true }
const decide = (vars, input) => {
  const data = { ...vars, batch: [input], i: 0 }
  const row = ROUTES.find(each => each.when === undefined || valueOf(each.when, data) === true)
  const set = Object.entries(row.set ?? {}).map(([name, source]) => [name, valueOf(source, data)])
  return { to: row.to, vars: { ...vars, ...Object.fromEntries(set) } }
}
const ACCOUNTING = { place: 'live.replay.invalid', costUnit: 'USD' }

/** The product on one call: the moment and the caller segment of its first hang-up, or null. */
function product(run) {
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
    // The recorded decisions name the questions n_closes, n_asks…; the product asks them as closes, asks…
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
                  SIDE.get(run.id)?.get(e.source_event_id) === undefined
                    ? []
                    : [
                        {
                          type: 'predicate',
                          name: 'lets_go',
                          probability: SIDE.get(run.id).get(e.source_event_id).lets_go,
                        },
                      ]),
                ],
              },
            },
          }
        : e
    for (const fact of wireFacts(message, ACCOUNTING)) segments.take(fact, deltaIdOf(message))
  }
  advance(Number.MAX_SAFE_INTEGER)
  segments.end()
  let vars = START
  for (const { fact, t } of out) {
    if (fact.kind !== 'event') continue
    const event = fact.event
    if (process.env.TRACE === run.id)
      console.log(
        'P',
        t,
        event.t,
        event.who,
        event.name ?? '',
        event.startMs,
        event.endMs ?? '',
        (event.text ?? '').slice(0, 20),
        event.probability ?? '',
      )
    const source = event.t === 'transcript' ? 'session.live-trace' : 'session.live-call'
    const next = decide(vars, { id: 'x', source, live: { call: 'c-1', event } })
    if (next.to === 'hang')
      return { t, startMs: vars.lastAt, firstT: firstT.get(vars.lastAt) ?? null }
    vars = next.vars
  }
  return null
}

// Round 6: one silence counted from the caller's last word (silenceMs) in place of the hold.
const SEG = {
  quietMs: 1500,
  gapMs: 1500,
  markHoldMs: 0,
  maxChars: 600,
  ...ROUND.seg,
  ...(ROUND.seg.silenceMs == null ? {} : { silence: () => ROUND.seg.silenceMs }),
}
const utteranceAt = (says, t) => {
  let found = null
  for (const each of says) if (t >= each.from) found = each
  return found
}
let same = 0
const differ = []
let calls = 0
for (const name of names)
  for (const call of loadRound(name)) {
    calls += 1
    const sim = firstHang(call, simFacts(call.run, SEG), {
      holdMs: 0,
      strong: 2,
      ...ROUND.rule,
      extra: SIDE.get(call.id) ?? new Map(),
    })
    const real = product({ ...call.run, id: call.id })
    if (process.env.TRACE === call.id)
      for (const f of simFacts(call.run, {
        quietMs: 1500,
        gapMs: 1500,
        markHoldMs: 0,
        maxChars: 600,
        ...ROUND.seg,
      }))
        console.log(
          'S',
          f.t,
          f.kind,
          f.who ?? '',
          f.kind === 'answer' ? f.segment.startMs : (f.startMs ?? ''),
          f.kind === 'segment' ? f.text.slice(0, 20) : JSON.stringify(f.probs ?? {}).slice(0, 120),
        )
    const simOn = sim === null ? null : (utteranceAt(call.says, sim.segment.firstT)?.id ?? null)
    const realOn =
      real === null
        ? null
        : real.firstT === null
          ? '?'
          : (utteranceAt(call.says, real.firstT)?.id ?? null)
    if (simOn === realOn && (sim === null || Math.abs(sim.t - real.t) <= 1)) same += 1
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
  `silence ${CALLER_SILENCE_MS} ms from the caller's last word; questions ${asks.map(a => `${a.about}/${a.name}@${a.from}`).join(' ')}`,
)
console.log(
  `product and simulator agree on ${same}/${calls} calls (same sentence, same moment within 1 ms)`,
)
for (const d of differ.slice(0, 12)) console.log('  differs', JSON.stringify(d))
if (same !== calls) process.exitCode = 1
