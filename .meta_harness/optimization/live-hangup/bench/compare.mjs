// Compares a candidate rule with the anchor on all 475 recorded calls: the four families of readings for both, per
// language and kind of call. Quality is the cost per call (10 for an interruption, 1 for a miss, 0 otherwise);
// latency is the dead air on the calls both rules hang up right. Each is a paired difference, candidate minus anchor,
// with a 95% interval from a Bayesian bootstrap by call. Latency is a resource reading, never mixed into quality.
// A candidate is a module whose default export is { name, seg, policy } (see ANCHOR in readings.mjs; seg from
// exchange.mjs `clock(ms)`, policy from `AND(closes, lets_go)` or your own `pass`).
// usage: node bench/compare.mjs <candidate.mjs> [--epsilon <cost per call>] [--json <file>]
// Without --epsilon it reports the interval only: ε is fixed before a round, in prereg/, not after the numbers.
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { ANCHOR, outcomesOf, family, split, langOf, kindOf } from './readings.mjs'

const [path, ...flags] = process.argv.slice(2)
if (!path)
  throw new Error('usage: node bench/compare.mjs <candidate.mjs> [--epsilon <s>] [--json <file>]')
const flag = name => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined)
const epsilon = flag('--epsilon') === undefined ? null : Number(flag('--epsilon'))
const candidate = (await import(pathToFileURL(resolve(path)).href)).default
if (
  typeof candidate?.name !== 'string' ||
  candidate.seg === undefined ||
  typeof candidate.policy?.pass !== 'function'
)
  throw new Error(
    `${path}: the default export must be { name, seg, policy } like ANCHOR in readings.mjs`,
  )
const a = outcomesOf(ANCHOR)
const b = outcomesOf(candidate)
const cells = outs => ({ all: family(outs), ...split(outs, o => `${langOf(o)}/${kindOf(o)}`) })
function pairedMean(d, seed0 = 2163) {
  let seed = seed0
  const u = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
  const draws = []
  for (let i = 0; i < 10000; i += 1) {
    const w = d.map(() => -Math.log(u() || 1e-12))
    const t = w.reduce((x, y) => x + y, 0)
    draws.push(d.reduce((acc, x, j) => acc + x * w[j], 0) / t)
  }
  draws.sort((x, y) => x - y)
  return {
    mean: d.length === 0 ? null : d.reduce((x, y) => x + y, 0) / d.length,
    low: draws[250],
    high: draws[9749],
    changed: d.filter(x => x !== 0).length,
    n: d.length,
  }
}
const costOf = o => (o.kind === 'early' ? 10 : o.kind === 'missed' ? 1 : 0)
const diffOf = (x, y) => {
  const A = new Map(x.map(o => [o.call, o]))
  const quality = pairedMean(y.map(o => costOf(o) - costOf(A.get(o.call))))
  const both = y.filter(o => o.kind === 'right' && A.get(o.call).kind === 'right')
  const latency = pairedMean(both.map(o => o.latency - A.get(o.call).latency))
  return { quality, latencyMs: latency }
}
const cellDiffs = Object.fromEntries(
  ['all', ...new Set(a.map(o => `${langOf(o)}/${kindOf(o)}`))].map(cell => {
    const keep = o => cell === 'all' || `${langOf(o)}/${kindOf(o)}` === cell
    return [cell, diffOf(a.filter(keep), b.filter(keep))]
  }),
)
// Quality: negative is better. Same within ±ε only when the whole interval is inside it; then the resources decide.
const verdict = d =>
  epsilon === null
    ? 'ε not fixed: interval only'
    : d.low >= -epsilon && d.high <= epsilon
      ? 'same quality'
      : d.high < 0
        ? 'better'
        : d.low > 0
          ? 'worse'
          : 'cannot tell'
const out = {
  anchor: ANCHOR.name,
  candidate: candidate.name,
  epsilon,
  paired: Object.fromEntries(
    Object.entries(cellDiffs).map(([k, d]) => [
      k,
      { ...d, quality: { ...d.quality, verdict: verdict(d.quality) } },
    ]),
  ),
  readings: { anchor: cells(a), candidate: cells(b) },
  note: 'Resources: compare decisionCallsPerCallRecorded and latency in readings; a quality-equal candidate that saves them is adopted, a better but costlier one goes to the owner.',
}
const at = flags.indexOf('--json')
if (at >= 0) writeFileSync(flags[at + 1], JSON.stringify(out, null, 1) + '\n')
const r = x => x.toFixed(2)
for (const [cell, d] of Object.entries(out.paired)) {
  const q = d.quality
  const l = d.latencyMs
  const lat =
    l.n === 0
      ? 'no call right in both'
      : `${Math.round(l.mean)} ms (${Math.round(l.low)} to ${Math.round(l.high)}) on ${l.n}`
  console.log(
    `${cell.padEnd(10)} Δ cost/call ${r(q.mean)} (${r(q.low)} to ${r(q.high)}), ${q.changed} calls changed: ${q.verdict} | Δ dead air ${lat}`,
  )
}
for (const side of ['anchor', 'candidate']) {
  const f = out.readings[side].all
  console.log(
    `${side.padEnd(9)} early ${f.algorithm.early} missed ${f.algorithm.missed} right ${f.algorithm.right} | dead air p50 ${f.latency.deadAirMsP50} p90 ${f.latency.deadAirMsP90}`,
  )
}
