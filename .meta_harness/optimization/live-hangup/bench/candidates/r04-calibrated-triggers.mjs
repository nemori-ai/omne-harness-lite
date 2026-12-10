import { gzLines } from '../sim.mjs'
import r01 from './r01-syntax-silence.mjs'

const ROWS = gzLines('side/r04-calibrated-triggers.jsonl.gz').filter(r => r.error === undefined)
const SIDE = new Map(ROWS.map(r => [`${r.call}|${r.lastId}`, r.answers]))
const GUARDS = ['asks', 'other_end', 'quote', 'later']

let callerTok = 0
let anchorCallerTok = 0
let modelTok = 0
let anchorModelTok = 0
for (const r of ROWS) {
  if (r.call.startsWith('m10hold:')) continue
  if (r.who === 'caller') {
    callerTok += r.inputTokens
    anchorCallerTok += r.inputTokens - 215
  } else {
    modelTok += r.inputTokens
    anchorModelTok += r.inputTokens - 159
  }
}

export const MEASURED_TOKEN_WEIGHTS = {
  callerScale: callerTok / anchorCallerTok,
  modelScale: modelTok / anchorModelTok,
}

export default {
  name: 'r04: calibrated triggers (6 caller predicates folding keep into later + sequence-closing-third lets_go, 1600/1850 ms)',
  seg: r01.seg,
  policy: {
    name: 'r04-calibrated-two-order',
    pass: () => true,
    tokenWeights: MEASURED_TOKEN_WEIGHTS,
    hang(timeline, _extra, call) {
      const callId = call?.id ?? ''
      const getA = fact => SIDE.get(`${callId}|${fact.segment.lastId}`) ?? {}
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
          const a = getA(fact)
          if (Math.max(...GUARDS.map(g => a[g] ?? 0)) >= 0.9) {
            vetoed = true
            order1 = false
            order2 = false
            continue
          }
          if ((a.closes ?? 0) >= 0.21) order1 = true
          if ((a.done ?? 0) >= 0.9) order2 = true
          if ((order1 || order2) && ok()) return { t: fact.t, segment: cur }
        } else if (fact.kind === 'answer' && fact.who === 'model') {
          const lg = getA(fact).lets_go ?? 0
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
