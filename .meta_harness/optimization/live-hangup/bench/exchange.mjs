// The closing exchange as the product's graph decides it, written once for the families of rounds 6 to 8.
// A policy says whether the two halves together end the call: pass(closeP, goP). Counting is conservative: a call is
// judged both as recorded and with the caller silent after each sentence, and the earlier sentence it ends on counts.
import { calls } from './data.mjs'
import { factsOf } from './sim.mjs'
import { seg } from './grid.mjs'
const GUARDS = ['n_asks', 'n_other_end', 'n_quote', 'n_later', 'n_keep']

/** The first hang-up of a policy on one timeline: { t, segment } or null. */
export function hangOf(timeline, extra, policy) {
  const {
    closesFrom = 0.2,
    goFrom = 0.9,
    guardFrom = 0.9,
    goQ = 'lets_go',
    pass,
    doneFrom = null,
  } = policy
  let cur = null
  let vetoed = false
  let closeP = null
  let go = null
  for (const fact of timeline) {
    if (fact.kind === 'delegation') {
      closeP = null
      go = null
      vetoed = true
    } else if (fact.kind === 'segment' && fact.who === 'caller') {
      cur = fact
      vetoed = false
      closeP = null
      go = go !== null && go.endMs >= fact.startMs ? go : null
    } else if (fact.kind === 'answer' && fact.who === 'caller') {
      if (cur === null || fact.segment.startMs !== cur.startMs || vetoed) continue
      if (Math.max(...GUARDS.map(g => fact.probs[g] ?? 0)) >= guardFrom) {
        vetoed = true
        closeP = null
        continue
      }
      // doneFrom: the caller answering the assistant's offer to end stands in for closes (rounds 5 and 8)
      const answered =
        doneFrom !== null &&
        { ...(extra.get(fact.segment.lastId) ?? {}), ...fact.probs }.done >= doneFrom
      const p = answered ? 1 : (fact.probs.n_closes ?? 0)
      if (p < closesFrom) continue
      closeP = p
      if (go !== null && go.endMs >= cur.startMs && pass(closeP, go.p))
        return { t: fact.t, segment: cur }
    } else if (fact.kind === 'answer' && fact.who === 'model') {
      if (cur !== null && fact.segment.endMs < cur.startMs) continue
      const p = { ...(extra.get(fact.segment.lastId) ?? {}), ...fact.probs }[goQ] ?? 0
      if (p < goFrom) continue
      go =
        go === null
          ? { p, endMs: fact.segment.endMs }
          : { p: Math.max(p, go.p), endMs: Math.max(go.endMs, fact.segment.endMs) }
      if (cur !== null && closeP !== null && pass(closeP, go.p)) return { t: fact.t, segment: cur }
    }
  }
  return null
}

/** Per call: the timeline as recorded, and one per sentence with the call cut where the next sentence's words begin. */
export function prepare(segOver, list = calls) {
  const S = seg(segOver)
  return list.map(({ set, call, override, extra }) => {
    const callerAt = call.run.events
      .filter(({ e }) => e.type === 'session.input_transcript.delta')
      .map(({ t }) => t)
    const cuts = call.says.map((say, k) => {
      const next = call.says[k + 1]
      const cut = next === undefined ? Infinity : (callerAt.find(t => t >= next.from) ?? Infinity)
      const run =
        cut === Infinity
          ? call.run
          : { ...call.run, events: call.run.events.filter(({ t }) => t < cut) }
      return cut === Infinity ? null : factsOf(run, S, override)
    })
    return { set, call, extra, full: factsOf(call.run, S, override), cuts }
  })
}
const indexOf = (call, segment) => call.says.findLastIndex(s => segment.firstT >= s.from)
export function outcomes(prepared, policy) {
  return prepared.map(({ set, call, extra, full, cuts }) => {
    const ends = call.says.some(s => s.label?.stratum === 'pos')
    const hits = []
    const whole = hangOf(full, extra, policy)
    if (whole !== null) hits.push({ k: indexOf(call, whole.segment), ...whole })
    cuts.forEach((timeline, k) => {
      if (timeline === null) return
      const hang = hangOf(timeline, extra, policy)
      if (hang !== null && indexOf(call, hang.segment) === k) hits.push({ k, ...hang })
    })
    if (hits.length === 0) return { set, call: call.id, ends, kind: ends ? 'missed' : 'quiet' }
    const first = hits.reduce((a, b) => (b.k < a.k || (b.k === a.k && b.t < a.t) ? b : a))
    const on = call.says[first.k]
    const stratum = on?.label?.stratum ?? 'none'
    return {
      set,
      call: call.id,
      ends,
      kind: stratum === 'pos' ? 'right' : stratum === 'amb' ? 'ambiguous' : 'early',
      text: on?.label?.text,
      heard: first.segment.text,
      latency: stratum === 'pos' ? first.t - on.to : null,
    }
  })
}
export const AND = (c, m) => ({
  name: `closes ≥ ${c} and lets_go ≥ ${m}`,
  closesFrom: c,
  goFrom: m,
  pass: () => true,
})
export const SUM = (w, theta, goFrom = 0.5) => ({
  name: `lets_go + ${w} × closes ≥ ${theta} (lets_go from ${goFrom})`,
  closesFrom: 0,
  goFrom,
  pass: (c, g) => g + w * c >= theta - 1e-9,
})
export const NOW = { quietMs: 1500, callerHoldMs: 2000 }
export const clock = S => ({ quietMs: 1500, callerHoldMs: 0, silence: () => S })
