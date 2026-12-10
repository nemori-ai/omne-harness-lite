// Round 2 alternative A (disjunctive guard pruning): merges 5 caller guards into 2 OR-joined predicates (side/compact-guards.jsonl.gz).
import { gzLines } from '../sim.mjs'
import r01 from './r01-syntax-silence.mjs'

const SIDE = new Map(
  gzLines('side/compact-guards.jsonl.gz')
    .filter(r => r.error === undefined)
    .map(r => [`${r.call}|${r.lastId}`, r.answers]),
)

export default {
  name: 'r02a: merged 2 disjunctive caller guards (guard_open + guard_noncall) + context model predicates',
  seg: r01.seg,
  policy: {
    name: 'merged-2-guards-two-order',
    pass: () => true,
    tokenWeights: { callerScale: 0.68, modelScale: 2.15 },
    hang(timeline, _extra, call) {
      const callId = call?.id ?? ''
      const getA = fact => SIDE.get(`${callId}|${fact.segment.lastId}`) ?? {}
      let cur = null
      let vetoed = false
      let order1 = false
      let order2 = false
      let bestLetsGo = 0
      let replyEndMs = -1
      let postCallerLetsGo = 0
      let preclosed = false
      let precloseEndMs = -1
      let turnOffered = false
      let turnOfferEndMs = -1
      const ok = () =>
        cur !== null && ((order1 && replyEndMs >= cur.startMs && bestLetsGo >= 0.9) || (order2 && postCallerLetsGo >= 0.71))
      for (const fact of timeline) {
        if (fact.kind === 'delegation') {
          order1 = false
          order2 = false
          bestLetsGo = 0
          replyEndMs = -1
          postCallerLetsGo = 0
          vetoed = true
          preclosed = false
        } else if (fact.kind === 'segment' && fact.who === 'caller') {
          cur = fact
          turnOffered = preclosed
          turnOfferEndMs = precloseEndMs
          preclosed = false
          vetoed = false
          order1 = false
          order2 = false
          postCallerLetsGo = 0
          if (replyEndMs < fact.startMs) {
            bestLetsGo = 0
            replyEndMs = -1
          }
        } else if (fact.kind === 'answer' && fact.who === 'caller') {
          if (cur === null || fact.segment.startMs !== cur.startMs || vetoed) continue
          const a = getA(fact)
          if (Math.max(a.guard_open ?? 0, a.guard_noncall ?? 0) >= 0.9) {
            vetoed = true
            order1 = false
            order2 = false
            continue
          }
          if ((a.closes ?? 0) >= 0.25) order1 = true
          if (turnOffered && (a.done ?? 0) >= 0.9) order2 = true
          if ((order1 || order2) && ok()) return { t: fact.t, segment: cur }
        } else if (fact.kind === 'answer' && fact.who === 'model') {
          const a = getA(fact)
          const lg = a.lets_go ?? 0
          const oc = a.offers_close ?? 0
          if (oc >= 0.85 && lg < 0.5) {
            preclosed = true
            precloseEndMs = fact.segment.endMs
          } else preclosed = false
          if (cur !== null && fact.segment.endMs >= cur.startMs) {
            bestLetsGo = Math.max(bestLetsGo, lg)
            replyEndMs = Math.max(replyEndMs, fact.segment.endMs)
          }
          if (cur !== null && fact.segment.startMs >= cur.startMs && fact.segment.endMs > turnOfferEndMs)
            postCallerLetsGo = Math.max(postCallerLetsGo, lg)
          if (cur !== null && (order1 || order2) && ok()) return { t: fact.t, segment: cur }
        }
      }
      return null
    },
  },
}
