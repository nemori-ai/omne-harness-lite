import { seg } from '../grid.mjs'
import { factsOf, gzLines } from '../sim.mjs'
import r01 from './r01-syntax-silence.mjs'

const PHASE_ROWS = gzLines('side/r06-phase-tracker.jsonl.gz')
const PHASE_BY_SEG = new Map(PHASE_ROWS.map(r => [`${r.call}|${r.lastId}`, r]))

const GUARDS = ['n_asks', 'n_other_end', 'n_quote', 'n_later', 'n_keep']
const GUARD_FROM = 0.9
const CLOSES_FROM = 0.21
const LETS_GO_FROM = 0.9
const DONE_FROM = 0.9
const DONE_LETS_GO_FROM = 0.71
const OFFERED_DONE_FROM = 0.85
const OFFERED_ACK_LETS_GO_FROM = 0.25
const ACTIVE_TASK_PROB_FROM = 0.75
const WARM_DECIDE_RTT_MS = 160
const CALLER_SCALE = 7 / 6
const MODEL_SCALE = 1

const INITIAL_PHASE = {
  choice: 'open_ready',
  probabilities: {
    task_or_list: 0,
    subtopic_wrap: 0,
    whole_call_close_offered: 0,
    open_ready: 1,
  },
}

const SEG_SPEC = seg(r01.seg)
const MODEL_FACTS_CACHE = new Map()

function modelSegmentsOf(row) {
  const callId = row.call.id
  let cached = MODEL_FACTS_CACHE.get(callId)
  if (cached === undefined) {
    cached = factsOf(row.call.run, SEG_SPEC, row.override).filter(
      f => f.kind === 'segment' && f.who === 'model',
    )
    MODEL_FACTS_CACHE.set(callId, cached)
  }
  return cached
}

function timelineWithPhaseArrivals(timeline, callId) {
  const events = []
  timeline.forEach((fact, idx) => {
    events.push({ ...fact, _order: idx * 2 })
    if (fact.kind === 'segment' && fact.who === 'model') {
      const phaseRow = PHASE_BY_SEG.get(`${callId}|${fact.lastId}`)
      if (phaseRow === undefined && callId !== '') {
        throw new Error(`missing r06 phase row for ${callId}|${fact.lastId}`)
      }
      if (phaseRow !== undefined) {
        events.push({
          kind: 'phase_ready',
          t: fact.t + WARM_DECIDE_RTT_MS,
          segment: fact,
          phaseRow,
          _order: idx * 2 + 1,
        })
      }
    }
  })
  events.sort((a, b) => a.t - b.t || a._order - b._order)
  return events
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
    preHangTokens += baseTok * (isCaller ? CALLER_SCALE : MODEL_SCALE)
  }
  for (const modelFact of modelSegmentsOf(row)) {
    const phaseRow = PHASE_BY_SEG.get(`${callId}|${modelFact.lastId}`)
    if (phaseRow === undefined) {
      throw new Error(`missing r06 phase row for ${callId}|${modelFact.lastId}`)
    }
    recordedCalls += 1
    if (modelFact.t <= cutoff) {
      preHangCalls += 1
      preHangTokens += phaseRow.inputTokens
    }
  }
  return { recordedCalls, preHangCalls, preHangTokens: Math.round(preHangTokens) }
}

export default {
  name: 'r06: async turn-settled live_decide macro-phase tracker (160 ms warm causal arrival) gating two-order closing exchange (1600/1850 ms)',
  seg: r01.seg,
  policy: {
    name: 'r06-async-phase-gated-two-order',
    pass: () => true,
    callTokens,
    hang(timeline, extra, call) {
      const callId = call?.id ?? ''
      const events = timelineWithPhaseArrivals(timeline, callId)
      const getP = (fact, key) =>
        ({ ...(extra.get(fact.segment.lastId) ?? {}), ...fact.probs })[key] ?? 0
      let phase = INITIAL_PHASE
      let turnPhase = INITIAL_PHASE
      let cur = null
      let vetoed = false
      let answeredCaller = false
      let closesP = 0
      let doneP = 0
      let bestLetsGo = 0
      let replyEndMs = -1

      const canHang = () => {
        if (cur === null || vetoed || !answeredCaller || replyEndMs < cur.startMs) return false
        if (turnPhase.choice === 'whole_call_close_offered') {
          return (
            (doneP >= OFFERED_DONE_FROM && bestLetsGo >= OFFERED_ACK_LETS_GO_FROM) ||
            (closesP >= CLOSES_FROM && bestLetsGo >= DONE_LETS_GO_FROM)
          )
        }
        const suppressOrder2 =
          (turnPhase.probabilities.task_or_list ?? 0) >= ACTIVE_TASK_PROB_FROM ||
          turnPhase.choice === 'subtopic_wrap'
        if (!suppressOrder2 && doneP >= DONE_FROM && bestLetsGo >= DONE_LETS_GO_FROM) return true
        return closesP >= CLOSES_FROM && bestLetsGo >= LETS_GO_FROM
      }

      for (const fact of events) {
        if (fact.kind === 'phase_ready') {
          phase = fact.phaseRow
          if (cur !== null && fact.segment.startMs < cur.startMs) {
            turnPhase = fact.phaseRow
            if (canHang()) return { t: fact.t, segment: cur }
          }
        } else if (fact.kind === 'delegation') {
          answeredCaller = false
          closesP = 0
          doneP = 0
          bestLetsGo = 0
          replyEndMs = -1
          vetoed = true
        } else if (fact.kind === 'segment' && fact.who === 'caller') {
          cur = fact
          turnPhase = phase
          vetoed = false
          answeredCaller = false
          closesP = 0
          doneP = 0
          if (replyEndMs < fact.startMs) {
            bestLetsGo = 0
            replyEndMs = -1
          }
        } else if (fact.kind === 'answer' && fact.who === 'caller') {
          if (cur === null || fact.segment.startMs !== cur.startMs || vetoed) continue
          if (Math.max(...GUARDS.map(g => fact.probs[g] ?? 0)) >= GUARD_FROM) {
            vetoed = true
            answeredCaller = false
            continue
          }
          closesP = fact.probs.n_closes ?? 0
          doneP = getP(fact, 'done')
          answeredCaller = true
          if (canHang()) return { t: fact.t, segment: cur }
        } else if (fact.kind === 'answer' && fact.who === 'model') {
          const lg = getP(fact, 'lets_go')
          if (cur !== null && fact.segment.endMs >= cur.startMs) {
            bestLetsGo = Math.max(bestLetsGo, lg)
            replyEndMs = Math.max(replyEndMs, fact.segment.endMs)
          }
          if (canHang()) return { t: fact.t, segment: cur }
        }
      }
      return null
    },
  },
}
