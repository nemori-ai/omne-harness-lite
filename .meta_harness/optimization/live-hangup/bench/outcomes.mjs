// Reproduces from data/ alone the outcomes #2163 closed with: the start, rounds 1 to 4 and 6, the clock sweep, rounds 7
// and 8. Each sentence is judged with the caller silent after it. Every score and every per-call outcome is compared with
// the copies in rounds/2163/; the first difference exits 1. usage: node bench/outcomes.mjs
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { loadRound, factsOf, firstHang } from './sim.mjs'
import { rule, seg } from './grid.mjs'
import { calls, decisionsOf } from './data.mjs'
import { R4, score } from './joint.mjs'
import { prepare, outcomes, AND, NOW, clock } from './exchange.mjs'
import { PICKED } from './picked.mjs'

/** The old simulator's rules, each sentence judged on the call cut where the next sentence's words begin. */
function strict(list, segOver, options) {
  const S = seg(segOver)
  return list.map(({ set, call, override, extra }) => {
    const ends = call.says.some(s => s.label?.stratum === 'pos')
    const callerAt = call.run.events
      .filter(({ e }) => e.type === 'session.input_transcript.delta')
      .map(({ t }) => t)
    for (let k = 0; k < call.says.length; k += 1) {
      const next = call.says[k + 1]
      const cut = next === undefined ? Infinity : (callerAt.find(t => t >= next.from) ?? Infinity)
      const run =
        cut === Infinity
          ? call.run
          : { ...call.run, events: call.run.events.filter(({ t }) => t < cut) }
      const hang = firstHang(
        { ...call, run },
        factsOf(run, S, override),
        rule({ ...R4, ...options, extra }),
      )
      if (hang === null || hang.segment.firstT < call.says[k].from) continue
      const stratum = call.says[k].label?.stratum ?? 'none'
      return {
        set,
        call: call.id,
        ends,
        kind: stratum === 'pos' ? 'right' : stratum === 'amb' ? 'ambiguous' : 'early',
        latency: stratum === 'pos' ? hang.t - call.says[k].to : null,
      }
    }
    return { set, call: call.id, ends, kind: ends ? 'missed' : 'quiet' }
  })
}
const unshifted = calls.map(c => (c.set === 'recorded' ? { ...c, override: null } : c))
const HOLD = { quietMs: 1500, callerHoldMs: 2000 }
const START = {
  caller: 'single',
  tc: 0.5,
  tg: 1,
  gate: 'pair',
  tm: 0.95,
  strong: 2,
  voids: false,
  rescue: undefined,
  replyBye: null,
  replyQ: undefined,
}
const R12 = { tc: 0.8, rescue: null, replyBye: null, replyQ: undefined }
const R3 = { tc: 0.8, rescue: { low: 0.3, tm: 0.8 }, replyBye: null, replyQ: undefined }
const rules = {
  start: {
    name: '起点：`end_call` 0.5 配模型 `farewell` 0.95',
    outs: strict(calls, { quietMs: 1500, callerHoldMs: 0 }, START),
  },
  r1: { name: '第一轮：拆题、压 2 秒、等模型说完一句', outs: strict(unshifted, HOLD, R12) },
  r2: { name: '第二轮：`asks` 不把请人挂断当请求', outs: strict(calls, HOLD, R12) },
  r3: { name: '第三轮：`closes` 0.3 配模型道别也挂', outs: strict(calls, HOLD, R3) },
  r4: {
    name: '第四轮：收尾交换（`closes` 0.2，模型放人走 0.9）',
    outs: outcomes(prepare(NOW), AND(0.2, 0.9)),
  },
  r6: {
    name: '第六轮：静默只用一口钟（最后一个字之后 2 秒）',
    outs: outcomes(prepare(clock(2000)), AND(0.2, 0.9)),
  },
}
const SETS = ['recorded', 'mtdev', 'mtheld', 'mtfresh']
const pack = outs => ({
  all: score(outs),
  multi: score(outs.filter(o => o.set !== 'recorded')),
  sets: Object.fromEntries(SETS.map(s => [s, score(outs.filter(o => o.set === s))])),
})
const out = {
  counting: 'each sentence judged with the caller silent after it',
  rules: Object.fromEntries(
    Object.entries(rules).map(([k, r]) => [k, { name: r.name, ...pack(r.outs) }]),
  ),
}
// The clock sweep of round 6 under the round-4 exchange.
out.clock = [1500, 1750, 2000, 2250, 2500, 3000].map(S => ({
  S,
  ...score(outcomes(prepare(clock(S)), AND(0.2, 0.9))),
}))
// Round 7's A/B and round 8's confirmation, under the shipped rule.
const arm = (rounds, keep) =>
  rounds
    .flatMap(loadRound)
    .filter(c => keep(c.run.call.id))
    .map(call => ({ set: call.round, call, override: null, extra: decisionsOf(call) }))
const shipped = rows => outcomes(prepare(clock(2000), rows), AND(0.2, 0.9))
const cat = id => id.split(':')[1].replace(/^mt-/u, '').replace(/-\d+$/u, '')
const byCat = outs =>
  Object.fromEntries(
    [...new Set(outs.map(o => cat(o.call)))].map(c => [
      c,
      score(outs.filter(o => cat(o.call) === c)),
    ]),
  )
const off = shipped(arm(['mtdev', 'mtheld', 'mtfresh'], id => PICKED.includes(id)))
const on = shipped(arm(['mtona', 'mtonb'], () => true))
const fresh = shipped(arm(['mtdone'], () => true))
out.round7 = { off: score(off), on: score(on), offByCat: byCat(off), onByCat: byCat(on) }
out.round8 = {
  shipped: score(fresh),
  candidate: score(
    outcomes(
      prepare(
        clock(2000),
        arm(['mtdone'], () => true),
      ),
      { ...AND(0.2, 0.9), doneFrom: 0.9 },
    ),
  ),
}
const slim = outs =>
  outs.map(o => ({
    set: o.set,
    call: o.call,
    ends: o.ends,
    kind: o.kind,
    latency: o.latency ?? null,
  }))
const REF = new URL('../rounds/2163/', import.meta.url)
const want = JSON.parse(readFileSync(new URL('summary.json', REF), 'utf8'))
const got = JSON.parse(JSON.stringify(out))
const perCall = {
  start: slim(rules.start.outs),
  r4: slim(rules.r4.outs),
  r6: slim(rules.r6.outs),
  round7: { off: slim(off), on: slim(on) },
  round8: slim(fresh),
}
const kept = JSON.parse(gunzipSync(readFileSync(new URL('outcomes.json.gz', REF))).toString('utf8'))
const keptCalls = { ...kept.outs, round7: kept.round7, round8: kept.round8 }
const flat = (x, at = '') =>
  Array.isArray(x)
    ? x.flatMap((v, i) => flat(v, `${at}[${i}]`))
    : x !== null && typeof x === 'object'
      ? Object.entries(x).flatMap(([k, v]) => flat(v, `${at}.${k}`))
      : [[at, x]]
let differ = 0
for (const [name, a, b] of [
  ['scores', got, want],
  ['per-call outcomes', perCall, keptCalls],
]) {
  const fa = new Map(flat(a)),
    fb = new Map(flat(b))
  const keys = [...new Set([...fa.keys(), ...fb.keys()])].filter(k => fa.get(k) !== fb.get(k))
  for (const k of keys.slice(0, 10))
    console.log(`${name} differ at ${k}: ${fa.get(k)} vs #2163 ${fb.get(k)}`)
  differ += keys.length
  if (keys.length === 0) console.log(`${name}: ${fa.size}/${fb.size} values identical to #2163`)
}
if (differ > 0) process.exitCode = 1
const show = t =>
  `e${t.early} m${t.missed} r${t.right} cost ${t.cost} P ${(100 * t.precision).toFixed(1)} R ${(100 * t.recall).toFixed(1)} p50 ${t.p50} p90 ${t.p90}`
for (const [k, r] of Object.entries(out.rules))
  console.log(
    k.padEnd(6),
    `342: ${show(r.sets.recorded)} | multi 92: ${show(r.multi)} | all: ${show(r.all)}`,
  )
for (const c of out.clock) console.log(`clock ${c.S}: ${show(c)}`)
console.log(`round 7 OFF ${show(out.round7.off)} | ON ${show(out.round7.on)}`)
console.log(
  `round 8 shipped ${JSON.stringify([out.round8.shipped.early, out.round8.shipped.missed, out.round8.shipped.right])} candidate ${JSON.stringify([out.round8.candidate.early, out.round8.candidate.missed, out.round8.candidate.right])}`,
)
