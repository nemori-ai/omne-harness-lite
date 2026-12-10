// Round 2 candidate: Zero-Extra-Model-Predicate Two-Order Closing Automaton (5 atomic guards + closes@0.21 + done@0.90, 1 model lets_go@0.90/0.71).
import r01 from './r01-syntax-silence.mjs'
const GUARDS = ['n_asks', 'n_other_end', 'n_quote', 'n_later', 'n_keep']
const MODEL_OFFER_CUE = /[?？吗呢吧]$/u

export default {
  name: 'r02: two-order closing automaton (closes ≥ 0.21 & lets_go ≥ 0.90, or after model question done ≥ 0.90 & reply lets_go ≥ 0.71; trimmed 7+1 asks)',
  seg: r01.seg,
  policy: {
    name: 'two-order-closing-automaton',
    pass: () => true,
    tokenWeights: { callerScale: 0.9964, modelScale: 0.9494 },
    hang(timeline, extra) {
      const getP = (fact, key) => ({ ...(extra.get(fact.segment.lastId) ?? {}), ...fact.probs })[key] ?? 0
      let cur = null
      let vetoed = false
      let order1 = false
      let order2 = false
      let bestLetsGo = 0
      let replyEndMs = -1
      let postOfferLetsGo = 0
      let modelAsked = false
      let modelAskEndMs = -1
      let turnAsked = false
      let turnAskEndMs = -1
      const ok = () =>
        cur !== null && ((order1 && replyEndMs >= cur.startMs && bestLetsGo >= 0.9) || (order2 && postOfferLetsGo >= 0.71))
      for (const fact of timeline) {
        if (fact.kind === 'delegation') {
          order1 = false
          order2 = false
          bestLetsGo = 0
          replyEndMs = -1
          postOfferLetsGo = 0
          vetoed = true
          modelAsked = false
        } else if (fact.kind === 'segment' && fact.who === 'model') {
          const clean = fact.text.trim().replace(/[.。!！"'”’]+$/u, '')
          if (MODEL_OFFER_CUE.test(clean)) {
            modelAsked = true
            modelAskEndMs = fact.endMs
          }
        } else if (fact.kind === 'segment' && fact.who === 'caller') {
          cur = fact
          turnAsked = modelAsked
          turnAskEndMs = modelAskEndMs
          modelAsked = false
          vetoed = false
          order1 = false
          order2 = false
          if (replyEndMs < fact.startMs) {
            bestLetsGo = 0
            replyEndMs = -1
            postOfferLetsGo = 0
          } else if (turnAsked && replyEndMs <= turnAskEndMs) {
            postOfferLetsGo = 0
          }
        } else if (fact.kind === 'answer' && fact.who === 'caller') {
          if (cur === null || fact.segment.startMs !== cur.startMs || vetoed) continue
          if (Math.max(...GUARDS.map(g => fact.probs[g] ?? 0)) >= 0.9) {
            vetoed = true
            order1 = false
            order2 = false
            continue
          }
          if ((fact.probs.n_closes ?? 0) >= 0.21) order1 = true
          if (turnAsked && getP(fact, 'done') >= 0.9) order2 = true
          if ((order1 || order2) && ok()) return { t: fact.t, segment: cur }
        } else if (fact.kind === 'answer' && fact.who === 'model') {
          const lg = getP(fact, 'lets_go')
          if (cur !== null && fact.segment.endMs >= cur.startMs) {
            bestLetsGo = Math.max(bestLetsGo, lg)
            replyEndMs = Math.max(replyEndMs, fact.segment.endMs)
            if (!turnAsked || fact.segment.endMs > turnAskEndMs) postOfferLetsGo = Math.max(postOfferLetsGo, lg)
          }
          if (cur !== null && (order1 || order2) && ok()) return { t: fact.t, segment: cur }
        }
      }
      return null
    },
  },
}
