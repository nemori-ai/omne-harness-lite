// The four families of readings (algorithm, product, latency, resources) of a hang-up rule on all 475 recorded calls,
// split by language, by kind of call and by the instructions the call was recorded with. Scorer v1: the outcomes of
// problem.md (right, early, missed, ambiguous, quiet), each sentence judged with the caller silent after it.
// usage: node bench/readings.mjs [--json <file>]   (rules: the start of #2163 and the anchor, the rule the product runs)
import { writeFileSync } from 'node:fs'
import { loadRound } from './sim.mjs'
import { calls, decisionsOf } from './data.mjs'
import { score } from './joint.mjs'
import { prepare, outcomes, AND, clock } from './exchange.mjs'

const SCORER = 'v1'
const later = ['mtona', 'mtonb', 'mtdone']
  .flatMap(loadRound)
  .map(call => ({ set: call.round, call, override: null, extra: decisionsOf(call) }))
/** All 475 recorded calls, each with the answers the replay reads. */
export const ALL = [...calls, ...later]
const byId = new Map(ALL.map(c => [c.call.id, c]))
/** The rule the product runs (the anchor version): a candidate has the same shape. */
export const ANCHOR = {
  name: "anchor: closes ≥ 0.2 and lets_go ≥ 0.9, after 2 s of silence from the caller's last word",
  seg: clock(2000),
  policy: AND(0.2, 0.9),
}
/** The per-call outcomes of a rule on all calls. */
export const outcomesOf = rule => outcomes(prepare(rule.seg, ALL), rule.policy)

const decisionsIn = run =>
  run.events.filter(
    ({ e }) => e.type === 'decision.event' && e.event?.type === 'decision.completed',
  ).length
const q = (xs, p) =>
  xs.length === 0
    ? null
    : [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]
const pct = x => (x === null ? null : Math.round(1000 * x) / 10)
export function family(outs) {
  const s = score(outs)
  const rows = outs.map(o => byId.get(o.call))
  const seconds = rows.map(r => r.call.run.closed?.seconds ?? 0)
  const decisions = rows.map(r => decisionsIn(r.call.run))
  const per100 = k => Math.round((1000 * s[k]) / outs.length) / 10
  return {
    calls: outs.length,
    algorithm: {
      right: s.right,
      early: s.early,
      missed: s.missed,
      ambiguous: s.ambiguous,
      quiet: s.quiet,
      precision: pct(s.precision),
      recall: pct(s.recall),
      cost: s.cost,
    },
    product: {
      interruptedPer100Calls: per100('early'),
      manualHangUpsPer100Calls: per100('missed'),
      // the caller's seconds: dead air after the goodbye, plus a miss counted as `m` seconds and an interruption as 10 m
      callerSecondsPerCall: Object.fromEntries(
        [5, 10, 15, 30].map(m => [m, Math.round((10 * score(outs, m).seconds) / outs.length) / 10]),
      ),
    },
    latency: { deadAirMsP50: s.p50, deadAirMsP90: s.p90, deadAirMsMean: s.mean },
    resources: {
      decisionCallsPerCallRecorded:
        Math.round((10 * decisions.reduce((a, b) => a + b, 0)) / outs.length) / 10,
      callSecondsRecordedP50: q(seconds, 0.5),
      callSecondsRecordedTotal: seconds.reduce((a, b) => a + b, 0),
    },
  }
}
export const langOf = o => byId.get(o.call).call.run.call.lang
export const kindOf = o => (byId.get(o.call).call.run.call.after === undefined ? 'single' : 'multi')
const OLD = new Set(['recorded', 'mtdev', 'mtheld', 'mtfresh'])
const instructionsOf = o => (OLD.has(o.set) ? 'old' : 'new')
export const split = (outs, key) =>
  Object.fromEntries(
    [...new Set(outs.map(key))].sort().map(v => [v, family(outs.filter(o => key(o) === v))]),
  )
export function readingsOf(rule) {
  const outs = outcomesOf(rule)
  return {
    scorer: SCORER,
    rule: rule.name,
    all: family(outs),
    byLanguage: split(outs, langOf),
    byKind: split(outs, kindOf),
    byInstructions: split(outs, instructionsOf),
    byLanguageAndKind: split(outs, o => `${langOf(o)}/${kindOf(o)}`),
    notMeasured: [
      'difficulty (no panel yet)',
      'price of decision calls (the recordings carry no token counts)',
      'model replies cut by the hang-up',
    ],
  }
}
if (import.meta.url !== `file://${process.argv[1]}`) {
  // imported: nothing to print
} else {
  const result = readingsOf(ANCHOR)
  const at = process.argv.indexOf('--json')
  if (at > 0) writeFileSync(process.argv[at + 1], JSON.stringify(result, null, 1) + '\n')
  const show = (name, f) =>
    console.log(
      `${name.padEnd(10)} n ${String(f.calls).padStart(3)} | right ${f.algorithm.right} early ${f.algorithm.early} missed ${f.algorithm.missed} P ${f.algorithm.precision} R ${f.algorithm.recall} | cut off /100 ${f.product.interruptedPer100Calls} manual /100 ${f.product.manualHangUpsPer100Calls} | dead air p50 ${f.latency.deadAirMsP50} p90 ${f.latency.deadAirMsP90} | decisions/call ${f.resources.decisionCallsPerCallRecorded}`,
    )
  show('all', result.all)
  for (const [group, rows] of Object.entries({
    byLanguage: result.byLanguage,
    byKind: result.byKind,
    byInstructions: result.byInstructions,
    byLanguageAndKind: result.byLanguageAndKind,
  }))
    for (const [k, f] of Object.entries(rows)) show(k, f)
}
