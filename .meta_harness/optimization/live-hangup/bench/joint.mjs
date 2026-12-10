// The joint objective of rounds 6 to 8: every outcome in seconds of the caller's time after they wanted to leave.
// A right hang-up costs its delay; a missed one costs MISS seconds (the product's own journey gives up and presses
// hang up at 15 s); an early one costs 10 misses (the owner's ratio). Precision and recall are over whole calls.
import { firstHang } from './sim.mjs'
import { rule } from './grid.mjs'
// Round 3's rule, as opt/mt/eval-real.mjs of #2163 exported it.
const R3 = {
  caller: 'split',
  tc: 0.8,
  tg: 0.9,
  gate: 'reply',
  tm: 0,
  voids: true,
  rescue: { low: 0.3, tm: 0.8 },
}
export const R4 = {
  ...R3,
  tc: 0.7,
  tg: 0.9,
  rescue: { low: 0.2, tm: 0.9 },
  replyBye: 0.9,
  replyQ: 'lets_go',
}
export const MISS = 15
export function outcomesOf(rows, options = {}) {
  return rows.map(({ set, call, timeline, extra }) => {
    const hang = firstHang(call, timeline, rule({ ...R4, ...options, extra }))
    const ends = call.says.some(s => s.label?.stratum === 'pos')
    if (hang === null) return { set, call: call.id, ends, kind: ends ? 'missed' : 'quiet' }
    const on = call.says.filter(s => hang.segment.firstT >= s.from).at(-1)
    const stratum = on?.label?.stratum ?? 'none'
    return {
      set,
      call: call.id,
      ends,
      kind: stratum === 'pos' ? 'right' : stratum === 'amb' ? 'ambiguous' : 'early',
      text: on?.label?.text,
      heard: hang.segment.text,
      latency: stratum === 'pos' ? hang.t - on.to : null,
    }
  })
}
const n = (outs, k) => outs.filter(o => o.kind === k).length
const q = (xs, p) =>
  xs.length === 0 ? null : xs[Math.min(xs.length - 1, Math.floor(p * xs.length))]
export function score(outs, miss = MISS) {
  const lat = outs
    .filter(o => o.kind === 'right')
    .map(o => o.latency)
    .sort((a, b) => a - b)
  const [early, missed, right] = [n(outs, 'early'), n(outs, 'missed'), lat.length]
  const wait = lat.reduce((a, b) => a + b, 0) / 1000
  const closings = outs.filter(o => o.ends && o.kind !== 'ambiguous').length
  return {
    calls: outs.length,
    early,
    missed,
    right,
    ambiguous: n(outs, 'ambiguous'),
    quiet: n(outs, 'quiet'),
    cost: 10 * early + missed,
    precision: right + early === 0 ? null : right / (right + early),
    recall: closings === 0 ? null : right / closings,
    p50: q(lat, 0.5),
    p90: q(lat, 0.9),
    mean: right === 0 ? null : Math.round((wait / right) * 1000),
    // seconds of the caller's time, and the same in misses
    seconds: wait + miss * missed + 10 * miss * early,
    joint: (wait + miss * missed + 10 * miss * early) / miss,
  }
}
export const line = t =>
  `early ${String(t.early).padStart(2)} missed ${String(t.missed).padStart(3)} right ${String(t.right).padStart(3)} | P ${(100 * t.precision).toFixed(1)} R ${(100 * t.recall).toFixed(1)} | p50 ${String(t.p50).padStart(4)} p90 ${String(t.p90).padStart(4)} mean ${String(t.mean).padStart(4)} | cost ${String(t.cost).padStart(3)} joint ${t.joint.toFixed(1)}`
/** Grouped 5-fold CV by call on the joint objective: the candidate picked on four folds is scored on the fifth. */
export function crossValidate(candidates, miss = MISS, seed0 = 2163) {
  const ids = candidates[0].outs.map(o => o.call).sort()
  let seed = seed0
  const rand = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
  const fold = new Map(ids.map(id => [id, Math.floor(rand() * 5)]))
  const held = []
  const picks = new Map()
  for (let k = 0; k < 5; k += 1) {
    const train = c =>
      score(
        c.outs.filter(o => fold.get(o.call) !== k),
        miss,
      ).seconds
    const best = candidates.reduce((a, b) => (train(b) < train(a) ? b : a))
    held.push(...best.outs.filter(o => fold.get(o.call) === k))
    picks.set(best.name, (picks.get(best.name) ?? 0) + 1)
  }
  return { held, picks }
}
/** Paired Bayesian bootstrap by call of the difference b − a in seconds of the caller's time. */
export function paired(a, b, miss = MISS, seed0 = 2163) {
  const sec = o =>
    o.kind === 'right'
      ? o.latency / 1000
      : o.kind === 'missed'
        ? miss
        : o.kind === 'early'
          ? 10 * miss
          : 0
  const A = new Map(a.map(o => [o.call, sec(o)]))
  const d = b.map(o => sec(o) - A.get(o.call))
  let s = seed0
  const u = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296
  const draws = []
  for (let i = 0; i < 10000; i += 1) {
    const w = d.map(() => -Math.log(u() || 1e-12))
    const t = w.reduce((x, y) => x + y, 0)
    draws.push((d.reduce((acc, x, j) => acc + x * w[j], 0) / t) * d.length)
  }
  draws.sort((x, y) => x - y)
  return {
    diff: d.reduce((x, y) => x + y, 0),
    lo: draws[250],
    hi: draws[9749],
    p: draws.filter(x => x < 0).length / 10000,
    changed: d.filter(x => x !== 0).length,
  }
}
