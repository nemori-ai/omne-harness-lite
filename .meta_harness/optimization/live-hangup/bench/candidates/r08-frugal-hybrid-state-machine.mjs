import { seg } from '../grid.mjs'
import { factsOf, gzLines } from '../sim.mjs'

const EXCHANGE_ROWS = gzLines('side/r08-exchange-judge.jsonl.gz')
const EXCHANGE_BY_PAIR = new Map(
  EXCHANGE_ROWS.map(r => [`${r.call}|${r.callerLastId}|${r.modelLastId}`, r]),
)

const SENTENCE_END = /[.?!。？！…]$/u
const BASE_MARKED_SILENCE_MS = 1600
const BASE_UNMARKED_SILENCE_MS = 1850
export const WARM_DECIDE_RTT_MS = 160
export const CALLER_MARKED_SILENCE_MS = BASE_MARKED_SILENCE_MS - WARM_DECIDE_RTT_MS
export const CALLER_SILENCE_MS = BASE_UNMARKED_SILENCE_MS - WARM_DECIDE_RTT_MS

export const KEPT_GUARDS = ['n_asks', 'n_other_end', 'n_later']
const GUARD_FROM = 0.9
const RESCUE_GUARD_CEIL = 0.5
const CLOSES_FROM = 0.21
const LETS_GO_FROM = 0.9
const DONE_FROM = 0.9
const DONE_LETS_GO_FROM = 0.71

const CALLER_CLOSES_TRIGGER_FROM = 0.02
const CALLER_DONE_TRIGGER_FROM = 0.2
const MODEL_LETS_GO_TRIGGER_FROM = 0.05

const VETO_HOLD_PROB_FROM = 0.6
const VETO_ORDER1_TASK_PROB_FROM = 0.915
const VETO_ORDER2_TASK_PROB_FROM = 0.8
const VETO_ORDER2_HANG_BELOW = 0.7
const VETO_OPENING_TASK_PROB_FROM = 0.75

const RATIFY_HOLD_PROB_CEIL = 0.12
const RATIFY_ORDER1_CLOSE_PROB_FROM = 0.6
const RATIFY_ORDER2_CLOSE_PROB_FROM = 0.5
const RATIFY_HANG_FROM = 0.72
const RATIFY_STRONG_REPLY_HANG_FROM = 0.4
const RATIFY_DONE_FROM = 0.85
const RATIFY_MUTUAL_LETS_GO_FROM = 0.25

export const SHIPPED_MINUS_R08_CALLER_TOKENS = 418
export const ANCHOR_MINUS_R08_CALLER_TOKENS = 155

export const R08_SEG = {
  quietMs: 1500,
  callerHoldMs: 0,
  silence: (_probs, fact) =>
    SENTENCE_END.test(fact.text.trimEnd()) && [...fact.text.trim()].length >= 2
      ? CALLER_MARKED_SILENCE_MS
      : CALLER_SILENCE_MS,
}

const SEG_SPEC = seg(R08_SEG)
const FULL_TIMELINE_CACHE = new Map()

function fullTimelineOf(row) {
  const callId = row.call.id
  let cached = FULL_TIMELINE_CACHE.get(callId)
  if (cached === undefined) {
    cached = factsOf(row.call.run, SEG_SPEC, row.override)
    FULL_TIMELINE_CACHE.set(callId, cached)
  }
  return cached
}

export function collectLaunchedDecides(timeline, extra, callId) {
  const getP = (fact, key) =>
    ({ ...(extra.get(fact.segment.lastId) ?? {}), ...fact.probs })[key] ?? 0
  const allSegs = []
  const launchedKeys = new Set()
  const launches = []
  let cur = null
  let overlapModels = []
  let postModels = []
  let vetoed = false
  let answeredCaller = false
  let closesP = 0
  let doneP = 0

  const maybeLaunch = nowT => {
    if (cur === null || vetoed) return
    const reps = postModels.length > 0 ? postModels : overlapModels
    if (reps.length === 0) return
    const mLast = reps.at(-1)
    const key = `${callId}|${cur.lastId}|${mLast.lastId}`
    if (launchedKeys.has(key)) return
    const row = EXCHANGE_BY_PAIR.get(key)
    if (row === undefined) {
      throw new Error(`missing r08 exchange row for ${key}`)
    }
    launchedKeys.add(key)
    launches.push({ launchT: nowT, row })
  }

  for (const fact of timeline) {
    if (fact.kind === 'delegation') {
      vetoed = true
      answeredCaller = false
      closesP = 0
      doneP = 0
    } else if (fact.kind === 'segment') {
      if (fact.who === 'caller') {
        overlapModels = allSegs.filter(s => s.who === 'model' && s.endMs >= fact.startMs)
        cur = fact
        vetoed = false
        answeredCaller = false
        closesP = 0
        doneP = 0
        postModels = []
        allSegs.push(fact)
      } else {
        allSegs.push(fact)
        if (cur !== null && fact.endMs >= cur.startMs) {
          postModels.push(fact)
        }
      }
    } else if (fact.kind === 'answer' && fact.who === 'caller') {
      if (cur === null || fact.segment.startMs !== cur.startMs || vetoed) continue
      if (Math.max(...KEPT_GUARDS.map(g => fact.probs[g] ?? 0)) >= GUARD_FROM) {
        vetoed = true
        answeredCaller = false
        continue
      }
      closesP = fact.probs.n_closes ?? 0
      doneP = getP(fact, 'done')
      answeredCaller = true
      if (closesP >= CALLER_CLOSES_TRIGGER_FROM || doneP >= CALLER_DONE_TRIGGER_FROM) {
        maybeLaunch(fact.t)
      }
    } else if (fact.kind === 'answer' && fact.who === 'model') {
      const lg = getP(fact, 'lets_go')
      if (cur !== null && fact.segment.endMs >= cur.startMs && !vetoed) {
        if (
          lg >= MODEL_LETS_GO_TRIGGER_FROM ||
          (answeredCaller &&
            (closesP >= CALLER_CLOSES_TRIGGER_FROM || doneP >= CALLER_DONE_TRIGGER_FROM))
        ) {
          maybeLaunch(fact.t)
        }
      }
    }
  }
  return launches
}

export function callTokens(row, o) {
  const run = row.call.run
  const callId = row.call.id
  const cutoff = o.hangT ?? Infinity
  let recordedCalls = 0
  let preHangCalls = 0
  let preHangTokens = 0
  for (const { t, e } of run.events) {
    if (e.type !== 'decision.event' || e.event?.type !== 'decision.completed') continue
    recordedCalls += 1
    if (t > cutoff) continue
    preHangCalls += 1
    const raw = e.event.decision?.usage?.input_tokens ?? 0
    const nAsked = e.event.decision?.answers?.length || 1
    const isCaller = e.source_event_type === 'session.input_transcript.delta'
    const anchorCount = isCaller ? 6 : 1
    const baseTok = nAsked === anchorCount ? raw : raw * (anchorCount / nAsked)
    preHangTokens += isCaller ? Math.max(1, baseTok - ANCHOR_MINUS_R08_CALLER_TOKENS) : baseTok
  }
  for (const { launchT, row: judgeRow } of collectLaunchedDecides(
    fullTimelineOf(row),
    row.extra,
    callId,
  )) {
    recordedCalls += 1
    if (launchT <= cutoff) {
      preHangCalls += 1
      preHangTokens += judgeRow.inputTokens
    }
  }
  return { recordedCalls, preHangCalls, preHangTokens: Math.round(preHangTokens) }
}

export default {
  name: 'r08: frugal hybrid state machine (5+1 stream triggers pruning quote/keep + envelope-coupled 1440/1690 ms parallel live_decide)',
  seg: R08_SEG,
  policy: {
    name: 'r08-frugal-hybrid-state-machine',
    pass: () => true,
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
        ) {
          return pendingArrivals.shift()
        }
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
        if (row === undefined) {
          throw new Error(`missing r08 exchange row for ${key}`)
        }
        launchedKeys.add(key)
        pendingArrivals.push({
          kind: 'exchange_ready',
          t: nowT + WARM_DECIDE_RTT_MS,
          _seq: arrivalSeq,
          callerLastId: cur.lastId,
          modelLastId: mLast.lastId,
          row,
        })
        arrivalSeq += 1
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
        ) {
          return false
        }
        const j =
          latestJudge !== null &&
          latestJudge.callerLastId === cur.lastId &&
          latestJudge.modelLastId === mLast.lastId
            ? latestJudge.row
            : null

        if (j !== null) {
          const pTask = j.probabilities.ongoing_task_or_substep ?? 0
          const pHold = j.probabilities.hold_quote_or_aside ?? 0
          if (pHold >= VETO_HOLD_PROB_FROM) return false
          if (pTask >= VETO_ORDER1_TASK_PROB_FROM && doneP < RATIFY_DONE_FROM) return false
          if (
            pTask >= VETO_ORDER2_TASK_PROB_FROM &&
            j.hangNow < VETO_ORDER2_HANG_BELOW &&
            doneP >= RATIFY_DONE_FROM
          ) {
            return false
          }
          if (curPriorCount === 0 && pTask >= VETO_OPENING_TASK_PROB_FROM) return false
        }

        if (closesP >= CLOSES_FROM && bestLetsGo >= LETS_GO_FROM) return true
        if (doneP >= DONE_FROM && bestLetsGo >= DONE_LETS_GO_FROM) return true

        if (j === null || j.choice !== 'call_closing_complete' || guardMax >= RESCUE_GUARD_CEIL) {
          return false
        }
        const pClose = j.probabilities.call_closing_complete ?? 0
        const pHold = j.probabilities.hold_quote_or_aside ?? 0
        if (pHold >= RATIFY_HOLD_PROB_CEIL) return false

        if (
          latestLetsGo >= LETS_GO_FROM &&
          closesP >= CALLER_CLOSES_TRIGGER_FROM &&
          pClose >= RATIFY_ORDER1_CLOSE_PROB_FROM &&
          j.hangNow >= RATIFY_STRONG_REPLY_HANG_FROM
        ) {
          return true
        }
        if (
          doneP >= RATIFY_DONE_FROM &&
          latestLetsGo >= 0.01 &&
          pClose >= RATIFY_ORDER2_CLOSE_PROB_FROM &&
          j.hangNow >= RATIFY_HANG_FROM
        ) {
          return true
        }
        if (
          closesP >= CLOSES_FROM &&
          latestLetsGo >= RATIFY_MUTUAL_LETS_GO_FROM &&
          pClose >= RATIFY_ORDER1_CLOSE_PROB_FROM &&
          j.hangNow >= RATIFY_HANG_FROM
        ) {
          return true
        }
        return false
      }

      for (let fact = takeNextEvent(); fact !== null; fact = takeNextEvent()) {
        if (fact.kind === 'exchange_ready') {
          if (cur !== null && !vetoed && fact.callerLastId === cur.lastId) {
            latestJudge = fact
            if (canHang()) return { t: fact.t, segment: cur }
          }
        } else if (fact.kind === 'delegation') {
          answeredCaller = false
          closesP = 0
          doneP = 0
          guardMax = 0
          bestLetsGo = 0
          latestLetsGo = 0
          replyEndMs = -1
          vetoed = true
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
            if (cur !== null && fact.endMs >= cur.startMs) {
              postModels.push(fact)
            }
          }
        } else if (fact.kind === 'answer' && fact.who === 'caller') {
          if (cur === null || fact.segment.startMs !== cur.startMs || vetoed) continue
          guardMax = Math.max(...KEPT_GUARDS.map(g => fact.probs[g] ?? 0))
          if (guardMax >= GUARD_FROM) {
            vetoed = true
            answeredCaller = false
            latestJudge = null
            continue
          }
          closesP = fact.probs.n_closes ?? 0
          doneP = getP(fact, 'done')
          answeredCaller = true
          if (closesP >= CALLER_CLOSES_TRIGGER_FROM || doneP >= CALLER_DONE_TRIGGER_FROM) {
            maybeLaunchDecide(fact.t)
          }
          if (canHang()) return { t: fact.t, segment: cur }
        } else if (fact.kind === 'answer' && fact.who === 'model') {
          const lg = getP(fact, 'lets_go')
          if (cur !== null && fact.segment.endMs >= cur.startMs) {
            bestLetsGo = Math.max(bestLetsGo, lg)
            const reps = activeReplies()
            if (reps.length > 0 && reps.at(-1).lastId === fact.segment.lastId) {
              latestLetsGo = lg
            } else if (replyEndMs < cur.startMs) {
              latestLetsGo = lg
            }
            replyEndMs = Math.max(replyEndMs, fact.segment.endMs)
            if (
              !vetoed &&
              (lg >= MODEL_LETS_GO_TRIGGER_FROM ||
                (answeredCaller &&
                  (closesP >= CALLER_CLOSES_TRIGGER_FROM || doneP >= CALLER_DONE_TRIGGER_FROM)))
            ) {
              maybeLaunchDecide(fact.t)
            }
          }
          if (canHang()) return { t: fact.t, segment: cur }
        }
      }
      return null
    },
  },
}
