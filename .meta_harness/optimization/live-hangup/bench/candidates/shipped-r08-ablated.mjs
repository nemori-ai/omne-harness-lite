import { seg } from '../grid.mjs'
import { factsOf } from '../sim.mjs'
import r01 from './r01-syntax-silence.mjs'
import r08, {
  ANCHOR_MINUS_R08_CALLER_TOKENS,
  collectLaunchedDecides,
} from './r08-frugal-hybrid-state-machine.mjs'

const SEG_SPEC = seg(r01.seg)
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
  name: 'shipped-v3 (r08-ablated): 1600/1850 ms syntax-adaptive silence + 5+1 frugal stream triggers + parallel silence-window live_decide exchange judge',
  seg: r01.seg,
  policy: {
    ...r08.policy,
    name: 'frugal-hybrid-exchange-judge-1600-1850',
    callTokens,
  },
}
