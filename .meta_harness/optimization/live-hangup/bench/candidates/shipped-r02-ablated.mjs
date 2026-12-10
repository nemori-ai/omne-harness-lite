import r01 from './r01-syntax-silence.mjs'
const GUARDS = ['n_asks', 'n_other_end', 'n_quote', 'n_later', 'n_keep']

export default {
  name: 'shipped-v2: syntax-adaptive silence (1600/1850 ms) + two-order closing exchange (closes ≥ 0.21 & lets_go ≥ 0.90, or done ≥ 0.90 & lets_go ≥ 0.71)',
  seg: r01.seg,
  policy: {
    name: 'two-order-closing-exchange',
    pass: () => true,
    tokenWeights: { callerScale: 7 / 6, modelScale: 1 },
    hang(timeline, extra) {
      const getP = (fact, key) =>
        ({ ...(extra.get(fact.segment.lastId) ?? {}), ...fact.probs })[key] ?? 0
      let cur = null
      let vetoed = false
      let order1 = false
      let order2 = false
      let bestLetsGo = 0
      let replyEndMs = -1
      const ok = () =>
        cur !== null &&
        replyEndMs >= cur.startMs &&
        ((order1 && bestLetsGo >= 0.9) || (order2 && bestLetsGo >= 0.71))
      for (const fact of timeline) {
        if (fact.kind === 'delegation') {
          order1 = false
          order2 = false
          bestLetsGo = 0
          replyEndMs = -1
          vetoed = true
        } else if (fact.kind === 'segment' && fact.who === 'caller') {
          cur = fact
          vetoed = false
          order1 = false
          order2 = false
          if (replyEndMs < fact.startMs) {
            bestLetsGo = 0
            replyEndMs = -1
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
          if (getP(fact, 'done') >= 0.9) order2 = true
          if ((order1 || order2) && ok()) return { t: fact.t, segment: cur }
        } else if (fact.kind === 'answer' && fact.who === 'model') {
          const lg = getP(fact, 'lets_go')
          if (cur !== null && fact.segment.endMs >= cur.startMs) {
            bestLetsGo = Math.max(bestLetsGo, lg)
            replyEndMs = Math.max(replyEndMs, fact.segment.endMs)
          }
          if (cur !== null && (order1 || order2) && ok()) return { t: fact.t, segment: cur }
        }
      }
      return null
    },
  },
}
