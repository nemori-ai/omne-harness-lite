import { gzLines } from '../sim.mjs'
import { KEPT_GUARDS, WARM_DECIDE_RTT_MS } from './r08-frugal-hybrid-state-machine.mjs'
import shipped, { callTokens } from './shipped-r08-ablated.mjs'

const EXCHANGE_BY_PAIR = new Map(
  gzLines('side/r08-exchange-judge.jsonl.gz').map(r => [
    `${r.call}|${r.callerLastId}|${r.modelLastId}`,
    r,
  ]),
)

const SENTENCE_END = /[.?!。？！…]$/u
export const JR02_MARKED_SILENCE_MS = 1440
export const JR02_UNMARKED_SILENCE_MS = 1690
export const JR02_MODEL_DRAIN_MS = 350

export const JR02_SEG = {
  quietMs: 1500,
  callerHoldMs: 0,
  modelSilenceMs: JR02_MODEL_DRAIN_MS,
  silence: (_probs, fact) =>
    SENTENCE_END.test(fact.text.trimEnd()) && [...fact.text.trim()].length >= 2
      ? JR02_MARKED_SILENCE_MS
      : JR02_UNMARKED_SILENCE_MS,
}

export default {
  name: 'jr02: coupled 1440/1690 ms caller silence + 350 ms model anti-truncation drain + substantive external-agent ratification',
  seg: JR02_SEG,
  policy: {
    ...shipped.policy,
    name: 'jr02-coupled-drain-and-ratification',
    callTokens,
    hang(timeline, extra, call) {
      const callId = call?.id ?? ''
      const getP = (fact, key) =>
        ({ ...(extra.get(fact.segment.lastId) ?? {}), ...fact.probs })[key] ?? 0
      const baseEvents = timeline.map((fact, idx) => ({ ...fact, _seq: idx * 4 }))
      const pendingArrivals = []
      let arrivalSeq = 1
      const takeNextEvent = () => {
        if (baseEvents.length === 0 && pendingArrivals.length === 0) return null
        if (pendingArrivals.length === 0) return baseEvents.shift()
        pendingArrivals.sort((a, b) => a.t - b.t || a._seq - b._seq)
        if (baseEvents.length === 0) return pendingArrivals.shift()
        if (
          pendingArrivals[0].t < baseEvents[0].t ||
          (pendingArrivals[0].t === baseEvents[0].t && pendingArrivals[0]._seq < baseEvents[0]._seq)
        )
          return pendingArrivals.shift()
        return baseEvents.shift()
      }

      const allSegs = []
      const launchedKeys = new Set()
      let cur = null
      let curPriorCount = 0
      let overlapModels = []
      let postModels = []
      let vetoed = false
      let answeredCaller = false
      let closesP = 0
      let doneP = 0
      let guardMax = 0
      let bestLetsGo = 0
      let latestLetsGo = 0
      let replyEndMs = -1
      let latestJudge = null

      const activeReplies = () => (postModels.length > 0 ? postModels : overlapModels)
      const maybeLaunchDecide = nowT => {
        if (cur === null || vetoed || callId === '') return
        const reps = activeReplies()
        if (reps.length === 0) return
        const mLast = reps.at(-1)
        const key = `${callId}|${cur.lastId}|${mLast.lastId}`
        if (launchedKeys.has(key)) return
        const row = EXCHANGE_BY_PAIR.get(key)
        if (row === undefined) throw new Error(`missing r08 exchange row for ${key}`)
        launchedKeys.add(key)
        pendingArrivals.push({
          kind: 'exchange_ready',
          t: nowT + WARM_DECIDE_RTT_MS,
          _seq: arrivalSeq++,
          callerLastId: cur.lastId,
          modelLastId: mLast.lastId,
          row,
        })
      }

      const canHang = () => {
        if (cur === null || vetoed || !answeredCaller || replyEndMs < cur.startMs) return false
        const reps = activeReplies()
        if (reps.length === 0) return false
        const mLast = reps.at(-1)
        const key = `${callId}|${cur.lastId}|${mLast.lastId}`
        if (
          launchedKeys.has(key) &&
          (latestJudge === null ||
            latestJudge.callerLastId !== cur.lastId ||
            latestJudge.modelLastId !== mLast.lastId)
        )
          return false
        const j =
          latestJudge !== null &&
          latestJudge.callerLastId === cur.lastId &&
          latestJudge.modelLastId === mLast.lastId
            ? latestJudge.row
            : null

        if (j !== null) {
          const pTask = j.probabilities.ongoing_task_or_substep ?? 0
          const pHold = j.probabilities.hold_quote_or_aside ?? 0
          if (pHold >= 0.6) return false
          if (pTask >= 0.915 && doneP < 0.85) return false
          if (pTask >= 0.8 && j.hangNow < 0.7 && doneP >= 0.85) return false
          if (curPriorCount === 0 && pTask >= 0.75) return false
        }

        if (closesP >= 0.21 && bestLetsGo >= 0.9) return true
        if (doneP >= 0.9 && bestLetsGo >= 0.71) return true

        if (j === null || j.choice !== 'call_closing_complete' || guardMax >= 0.5) return false
        const pClose = j.probabilities.call_closing_complete ?? 0
        const pHold = j.probabilities.hold_quote_or_aside ?? 0
        if (pHold >= 0.12) return false

        if (latestLetsGo >= 0.9 && closesP >= 0.02 && pClose >= 0.6 && j.hangNow >= 0.4) return true
        if (doneP >= 0.85 && latestLetsGo >= 0.01 && pClose >= 0.5 && j.hangNow >= 0.72) return true
        if (closesP >= 0.21 && latestLetsGo >= 0.25 && pClose >= 0.6 && j.hangNow >= 0.72)
          return true
        // Substantive multi-word closing ratification (guards against bare 1-char backchannels like "行")
        const substantive = [...cur.text.trim()].length >= 12
        if (
          substantive &&
          closesP >= 0.02 &&
          latestLetsGo >= 0.01 &&
          pClose >= 0.52 &&
          j.hangNow >= 0.985
        )
          return true
        return false
      }

      for (let fact = takeNextEvent(); fact !== null; fact = takeNextEvent()) {
        if (fact.kind === 'exchange_ready') {
          if (cur !== null && !vetoed && fact.callerLastId === cur.lastId) {
            latestJudge = fact
            if (canHang()) return { t: fact.t, segment: cur }
          }
          continue
        }
        if (fact.kind === 'delegation') {
          vetoed = true
          answeredCaller = false
          closesP = 0
          doneP = 0
          guardMax = 0
          bestLetsGo = 0
          latestLetsGo = 0
          replyEndMs = -1
          latestJudge = null
        } else if (fact.kind === 'segment') {
          if (fact.who === 'caller') {
            overlapModels = allSegs.filter(s => s.who === 'model' && s.endMs >= fact.startMs)
            curPriorCount = allSegs.length - overlapModels.length
            cur = fact
            vetoed = false
            answeredCaller = false
            closesP = 0
            doneP = 0
            guardMax = 0
            latestJudge = null
            postModels = []
            if (replyEndMs < fact.startMs) {
              bestLetsGo = 0
              latestLetsGo = 0
              replyEndMs = -1
            }
            allSegs.push(fact)
          } else {
            allSegs.push(fact)
            if (cur !== null && fact.endMs >= cur.startMs) postModels.push(fact)
          }
        } else if (fact.kind === 'answer' && fact.who === 'caller') {
          if (cur === null || fact.segment.startMs !== cur.startMs || vetoed) continue
          guardMax = Math.max(...KEPT_GUARDS.map(g => fact.probs[g] ?? 0))
          if (guardMax >= 0.9) {
            vetoed = true
            answeredCaller = false
            latestJudge = null
            continue
          }
          closesP = fact.probs.n_closes ?? 0
          doneP = getP(fact, 'done')
          answeredCaller = true
          if (closesP >= 0.02 || doneP >= 0.2) maybeLaunchDecide(fact.t)
          if (canHang()) return { t: fact.t, segment: cur }
        } else if (fact.kind === 'answer' && fact.who === 'model') {
          if (cur !== null && fact.segment.endMs < cur.startMs) continue
          const lg = getP(fact, 'lets_go')
          bestLetsGo = Math.max(bestLetsGo, lg)
          const reps = activeReplies()
          if (reps.length > 0 && reps.at(-1).lastId === fact.segment.lastId) latestLetsGo = lg
          else if (replyEndMs < (cur?.startMs ?? 0)) latestLetsGo = lg
          replyEndMs = Math.max(replyEndMs, fact.segment.endMs)
          if (
            cur !== null &&
            !vetoed &&
            (lg >= 0.05 || (answeredCaller && (closesP >= 0.02 || doneP >= 0.2)))
          )
            maybeLaunchDecide(fact.t)
          if (canHang()) return { t: fact.t, segment: cur }
        }
      }
      return null
    },
  },
}
