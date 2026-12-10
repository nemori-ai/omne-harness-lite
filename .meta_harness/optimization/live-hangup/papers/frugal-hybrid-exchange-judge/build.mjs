import { readFileSync, writeFileSync } from 'node:fs'
import {
  ANCHOR,
  SPLITS,
  outcomesOf,
  langOf,
  kindOf,
  userClassOf,
  difficultyOf,
} from '../../bench/readings.mjs'
import { loadRound, factsOf, gzLines } from '../../bench/sim.mjs'
import { seg } from '../../bench/grid.mjs'
import r01 from '../../bench/candidates/r01-syntax-silence.mjs'
import shippedV2 from '../../bench/candidates/shipped-r02-ablated.mjs'
import shippedV3 from '../../bench/candidates/shipped-r08-ablated.mjs'
import {
  WARM_DECIDE_RTT_MS,
  CALLER_MARKED_SILENCE_MS as R08_SHORT_MARKED_MS,
  CALLER_SILENCE_MS as R08_SHORT_UNMARKED_MS,
  SHIPPED_MINUS_R08_CALLER_TOKENS,
  ANCHOR_MINUS_R08_CALLER_TOKENS,
  KEPT_GUARDS,
} from '../../bench/candidates/r08-frugal-hybrid-state-machine.mjs'

const outPath = process.argv[2]
if (!outPath) throw new Error('usage: node build.mjs <out.html>')
const here = p => new URL(p, import.meta.url)
const readJson = p => JSON.parse(readFileSync(here(p), 'utf8'))

const assert = (cond, msg) => {
  if (!cond) throw new Error(`Paper assertion failed: ${msg}`)
}

const MANIFEST = readJson('../../data/manifest.json')
const DIFF0 = readJson('../../data/difficulty.json')
const DIFF1 = readJson('../../data/difficulty-adopted.json')
const DIFF3 = readJson('../../data/difficulty-adopted-v3.json')
const ANCHOR_R = readJson('../../rounds/anchor-readings.json')
const SHIP_V2_R = readJson('../../rounds/shipped-readings.json')
const SHIP_V3 = readJson('../../rounds/shipped-v3-readings.json')
const ABL_V3 = readJson('../../rounds/ablation-v3.json')
const R01 = readJson('../../rounds/2026-12-10-panqiwei-r01-syntax-silence.json')
const R01_HOLD = readJson('../../rounds/2026-12-10-panqiwei-r01-holdout.json')
const R02A = readJson('../../rounds/2026-12-10-panqiwei-r02a-merged-guards.json')
const R02 = readJson('../../rounds/2026-12-10-panqiwei-r02-two-order-automaton.json')
const R03 = readJson('../../rounds/2026-12-10-panqiwei-r03-eager-front-ab.json')
const SHIP_V2_TUNE = readJson('../../rounds/2026-12-10-panqiwei-shipped-tuning.json')
const SHIP_V2_HOLD = readJson('../../rounds/2026-12-10-panqiwei-shipped-holdout.json')
const SHIP_V2_FRESH = readJson('../../rounds/2026-12-10-panqiwei-shipped-fresh.json')
const R04 = readJson('../../rounds/2026-12-10-panqiwei-r04-calibrated-triggers.json')
const R05 = readJson('../../rounds/2026-12-10-panqiwei-r05-subtopic-guarded-front.json')
const R06 = readJson('../../rounds/2026-12-10-panqiwei-r06-async-phase-tracker.json')
const R07 = readJson('../../rounds/2026-12-10-panqiwei-r07-parallel-silence-judge.json')
const R08 = readJson('../../rounds/2026-12-10-panqiwei-r08-frugal-hybrid-state-machine.json')
const R08_HOLD = readJson('../../rounds/2026-12-10-panqiwei-r08-holdout.json')
const SHIP_V3_TUNE = readJson('../../rounds/2026-12-10-panqiwei-shipped-r08-ablated-tuning.json')
const FRESH2 = readJson('../../rounds/2026-12-10-panqiwei-m10fresh2-confirmation.json')

const AB_SET_NAMES = new Set(['m10tune_r03', 'm10tune_r05'])
const setsList = Object.entries(MANIFEST.sets)
const mainSetsList = setsList.filter(([name]) => !AB_SET_NAMES.has(name))
const abSetsList = setsList.filter(([name]) => AB_SET_NAMES.has(name))
const totalCalls = setsList.reduce((acc, [, s]) => acc + s.calls, 0)
const abCalls = abSetsList.reduce((acc, [, s]) => acc + s.calls, 0)
const primaryCalls = totalCalls - abCalls

assert(abSetsList.length === AB_SET_NAMES.size, 'missing paired A/B sets in manifest.json')
assert(
  DIFF0.summary.totalCalls === primaryCalls && DIFF3.summary.totalCalls === primaryCalls,
  'difficulty v0/v3 totalCalls must match primaryCalls',
)
assert(
  DIFF0.summary.L1 + DIFF0.summary.L2 + DIFF0.summary.L3 === primaryCalls,
  'difficulty.json levels must sum to primaryCalls',
)
assert(
  DIFF3.summary.L1 + DIFF3.summary.L2 + DIFF3.summary.L3 === primaryCalls,
  'difficulty-adopted-v3.json levels must sum to primaryCalls',
)
assert(
  SHIP_V3.tuning.all.calls + SHIP_V3.holdout.all.calls + SHIP_V3.fresh.all.calls === primaryCalls,
  'shipped-v3 splits must sum to primaryCalls',
)
assert(
  SHIP_V3.tuning.difficultySource === 'difficulty-adopted-v3.json' &&
    SHIP_V3.holdout.difficultySource === 'difficulty-adopted-v3.json' &&
    SHIP_V3.fresh.difficultySource === 'difficulty-adopted-v3.json',
  'shipped-v3-readings must stratify by difficulty-adopted-v3.json',
)

const ablRow = (sp, id) => {
  const found = ABL_V3.splits[sp].rows.find(r => r.id === id)
  assert(Boolean(found), `missing ablation row ${sp}.${id}`)
  return found
}

for (const sp of ['tuning', 'holdout', 'fresh']) {
  const sAll = SHIP_V3[sp].all
  const aAll = ablRow(sp, 'shipped_r08_ablated').reading
  assert(
    sAll.calls === aAll.calls &&
      sAll.algorithm.cost === aAll.algorithm.cost &&
      sAll.algorithm.early === aAll.algorithm.early &&
      sAll.algorithm.missed === aAll.algorithm.missed &&
      sAll.algorithm.right === aAll.algorithm.right &&
      sAll.latency.deadAirMsP50 === aAll.latency.deadAirMsP50 &&
      sAll.resources.decisionInputTokensPerCallPreHang ===
        aAll.resources.decisionInputTokensPerCallPreHang,
    `shipped-v3-readings != ablation-v3 shipped_r08_ablated on ${sp}`,
  )
}

assert(
  SHIP_V3_TUNE.readings.candidate.all.algorithm.cost === SHIP_V3.tuning.all.algorithm.cost &&
    SHIP_V3_TUNE.readings.parent.all.algorithm.cost ===
      ablRow('tuning', 'shipped_r02_ablated').reading.algorithm.cost,
  'shipped-r08-ablated-tuning mismatch vs shipped-v3-readings / ablation-v3',
)
assert(
  FRESH2.readings.candidate.all.algorithm.cost === SHIP_V3.fresh.all.algorithm.cost &&
    FRESH2.readings.parent.all.algorithm.cost ===
      ablRow('fresh', 'shipped_r02_ablated').reading.algorithm.cost,
  'm10fresh2-confirmation mismatch vs shipped-v3-readings / ablation-v3',
)
assert(
  R08.readings.candidate.all.algorithm.cost ===
    ablRow('tuning', 'with_short_silence_1440_1690').reading.algorithm.cost &&
    R08.readings.candidate.all.resources.decisionInputTokensPerCallPreHang ===
      ablRow('tuning', 'with_short_silence_1440_1690').reading.resources
        .decisionInputTokensPerCallPreHang,
  'r08 tuning mismatch vs ablation-v3 short-silence row',
)
assert(
  R08_HOLD.readings.candidate.all.algorithm.cost ===
    ablRow('holdout', 'with_short_silence_1440_1690').reading.algorithm.cost &&
    R08_HOLD.readings.candidate.all.product.modelReplyCutPer100Hangups ===
      ablRow('holdout', 'with_short_silence_1440_1690').reading.product.modelReplyCutPer100Hangups,
  'r08 holdout mismatch vs ablation-v3 short-silence row',
)
assert(
  R07.readings.candidate.all.algorithm.cost ===
    ablRow('tuning', 'minus_stream_pruning_7plus1').reading.algorithm.cost &&
    R07.readings.candidate.all.resources.decisionInputTokensPerCallPreHang ===
      ablRow('tuning', 'minus_stream_pruning_7plus1').reading.resources
        .decisionInputTokensPerCallPreHang,
  'r07 tuning mismatch vs ablation-v3 minus_stream_pruning_7plus1 row',
)
assert(
  SHIP_V2_TUNE.readings.candidate.all.algorithm.cost === SHIP_V2_R.tuning.all.algorithm.cost &&
    SHIP_V2_HOLD.readings.candidate.all.algorithm.cost === SHIP_V2_R.holdout.all.algorithm.cost &&
    SHIP_V2_FRESH.readings.candidate.all.algorithm.cost === SHIP_V2_R.fresh.all.algorithm.cost,
  'shipped-v2 cross-file consistency check failed',
)

const perSetFacts = new Map()
let totalUtterances = 0
let primaryUtterances = 0
let primaryShouldHang = 0
let totalShouldHang = 0
for (const [name, meta] of setsList) {
  const loaded = loadRound(name)
  assert(loaded.length === meta.calls, `loaded calls != manifest calls for ${name}`)
  const utterances = loaded.reduce((acc, c) => acc + c.says.length, 0)
  const shouldHang = loaded.filter(c => c.says.some(s => s.label?.stratum === 'pos')).length
  const humanCalls = loaded.filter(c => (c.run.call.userClass ?? 'human') === 'human').length
  const extCalls = loaded.length - humanCalls
  const families = new Set(loaded.map(c => c.run.call.family).filter(Boolean)).size
  const turnDist = {}
  for (const c of loaded) turnDist[c.says.length] = (turnDist[c.says.length] ?? 0) + 1
  perSetFacts.set(name, {
    utterances,
    shouldHang,
    keepOpen: loaded.length - shouldHang,
    humanCalls,
    extCalls,
    families,
    turnDist,
  })
  totalUtterances += utterances
  totalShouldHang += shouldHang
  if (!AB_SET_NAMES.has(name)) {
    primaryUtterances += utterances
    primaryShouldHang += shouldHang
  }
}

const sideRows = gzLines('side/r08-exchange-judge.jsonl.gz')
assert(
  sideRows.length === MANIFEST.files['side/r08-exchange-judge.jsonl.gz'].lines,
  'side/r08-exchange-judge line count mismatch vs manifest',
)
const sideByCall = new Map()
for (const r of sideRows) {
  if (!sideByCall.has(r.call)) sideByCall.set(r.call, [])
  sideByCall.get(r.call).push(r)
}
const f2SideRows = sideRows.filter(r => r.call.startsWith('m10fresh2:'))
const quantile = (xs, p) =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]
const sideAllLatP50 = quantile(
  sideRows.map(r => r.latencyMs),
  0.5,
)
const f2SideMeanTok = Math.round(
  f2SideRows.reduce((acc, r) => acc + r.inputTokens, 0) / f2SideRows.length,
)

const SEG_V3 = seg(r01.seg)
const markedSilenceMs = R08_SHORT_MARKED_MS + WARM_DECIDE_RTT_MS
const unmarkedSilenceMs = R08_SHORT_UNMARKED_MS + WARM_DECIDE_RTT_MS
const anchorSilenceMs = ANCHOR.seg.silence()
const priceMatch = SHIP_V3.fresh.all.resources.priceTable.match(/\$([0-9.]+)\/1M/u)
assert(Boolean(priceMatch), 'failed to parse pricePerMillionUsd from priceTable')

const splitLive = {}
const allEarlyV3 = []
const preventedEarlyVsV2 = []
const oodAndMultilangCases = []
let rescuedTotalVsV2 = 0

for (const sp of ['tuning', 'holdout', 'fresh']) {
  const rowsById = new Map(SPLITS[sp].map(r => [r.call.id, r]))
  const outsA = new Map(outcomesOf(ANCHOR, sp).map(o => [o.call, o]))
  const outs2 = new Map(outcomesOf(shippedV2, sp).map(o => [o.call, o]))
  const outs3 = outcomesOf(shippedV3, sp)
  const counts = { right: 0, early: 0, missed: 0, ambiguous: 0, quiet: 0 }
  let sharedRight = 0
  let maskedNonPos = 0
  let maskedStrictZero = 0

  for (const x of outs3) {
    counts[x.kind] += 1
    const y2 = outs2.get(x.call)
    const yA = outsA.get(x.call)
    if (x.kind === 'right' && y2.kind === 'right') {
      sharedRight += 1
      const delta = x.latency - y2.latency
      if (delta <= 0) maskedNonPos += 1
      if (delta === 0) maskedStrictZero += 1
    }
    if (y2.kind === 'missed' && x.kind === 'right') rescuedTotalVsV2 += 1

    const inspectDetail = () => {
      const row = rowsById.get(x.call)
      const tl = factsOf(row.call.run, SEG_V3, row.override)
      const cAns = tl
        .filter(f => f.kind === 'answer' && f.who === 'caller')
        .map(f => ({
          text: f.segment.text,
          closes: f.probs.n_closes ?? 0,
          done: ({ ...(row.extra.get(f.segment.lastId) ?? {}), ...f.probs }).done ?? 0,
          guardMax: Math.max(...KEPT_GUARDS.map(g => f.probs[g] ?? 0)),
        }))
      const mAns = tl
        .filter(f => f.kind === 'answer' && f.who === 'model')
        .map(f => ({
          text: f.segment.text,
          letsGo: ({ ...(row.extra.get(f.segment.lastId) ?? {}), ...f.probs }).lets_go ?? 0,
        }))
      const judges = sideByCall.get(x.call) ?? []
      return {
        split: sp,
        call: x.call,
        lang: langOf(x),
        kind: kindOf(x),
        userClass: userClassOf(x),
        diff0: difficultyOf(x, 'difficulty.json'),
        diff3: difficultyOf(x, 'difficulty-adopted-v3.json'),
        anc: yA.kind,
        v2: y2.kind,
        v3: x.kind,
        latency: x.latency,
        earlyHeard: x.heard ?? '',
        earlyScript: x.text ?? '',
        lastScript: row.call.says.at(-1)?.label?.text ?? '',
        cAnsFirst: cAns[0] ?? null,
        cAnsLast: cAns.at(-1) ?? null,
        mAnsLast: mAns.at(-1) ?? null,
        judgeFirst: judges[0] ?? null,
        judgeLast: judges.at(-1) ?? null,
      }
    }

    if (x.kind === 'early') allEarlyV3.push(inspectDetail())
    if (y2.kind === 'early' && x.kind !== 'early') preventedEarlyVsV2.push(inspectDetail())
    if (
      (sp === 'fresh' && (x.kind === 'missed' || y2.kind !== x.kind)) ||
      (sp === 'holdout' && (x.kind === 'missed' || y2.kind !== x.kind)) ||
      (sp === 'tuning' && y2.kind === 'missed' && x.kind === 'right' && x.call.startsWith('m10'))
    ) {
      oodAndMultilangCases.push(inspectDetail())
    }
  }

  const target = SHIP_V3[sp].all.algorithm
  assert(
    counts.right === target.right &&
      counts.early === target.early &&
      counts.missed === target.missed &&
      counts.ambiguous === target.ambiguous &&
      counts.quiet === target.quiet,
    `live outcome replay mismatch vs shipped-v3-readings on ${sp}`,
  )
  assert(
    sharedRight === ablRow(sp, 'shipped_r08_ablated').pairedVsShippedR02.sharedRightCalls,
    `sharedRight mismatch vs ablation-v3 on ${sp}`,
  )
  splitLive[sp] = {
    outs3,
    rowsById,
    sharedRight,
    maskedNonPos,
    maskedStrictZero,
    maskedPct: ((100 * maskedNonPos) / sharedRight).toFixed(1),
  }
}

const tuningMissCategories = {
  noModelReply: 0,
  delegationVetoed: 0,
  guardBlocked: 0,
  conservativeBelowLine: 0,
  legacySingle: 0,
  legacyMulti: 0,
  multilangNew: 0,
}
for (const x of splitLive.tuning.outs3.filter(o => o.kind === 'missed')) {
  if (x.call.startsWith('m10')) tuningMissCategories.multilangNew += 1
  else if (kindOf(x) === 'single') tuningMissCategories.legacySingle += 1
  else tuningMissCategories.legacyMulti += 1

  const row = splitLive.tuning.rowsById.get(x.call)
  const tl = factsOf(row.call.run, SEG_V3, row.override)
  const lastC = tl.findLast(f => f.kind === 'segment' && f.who === 'caller')
  const hasReply =
    Boolean(lastC) &&
    tl.some(f => f.kind === 'segment' && f.who === 'model' && f.endMs >= lastC.startMs)
  const hasDel = Boolean(lastC) && tl.some(f => f.kind === 'delegation' && f.t >= lastC.firstT)
  const lastCAns =
    Boolean(lastC) &&
    tl.findLast(
      f => f.kind === 'answer' && f.who === 'caller' && f.segment.startMs === lastC.startMs,
    )
  const gMax = lastCAns ? Math.max(...KEPT_GUARDS.map(g => lastCAns.probs[g] ?? 0)) : 0
  if (!hasReply) tuningMissCategories.noModelReply += 1
  else if (hasDel) tuningMissCategories.delegationVetoed += 1
  else if (gMax >= 0.9) tuningMissCategories.guardBlocked += 1
  else tuningMissCategories.conservativeBelowLine += 1
}
assert(
  tuningMissCategories.noModelReply +
    tuningMissCategories.delegationVetoed +
    tuningMissCategories.guardBlocked +
    tuningMissCategories.conservativeBelowLine ===
    SHIP_V3.tuning.all.algorithm.missed,
  'tuning miss causal breakdown does not sum to tuning missed count',
)
assert(
  tuningMissCategories.legacySingle +
    tuningMissCategories.legacyMulti +
    tuningMissCategories.multilangNew ===
    SHIP_V3.tuning.all.algorithm.missed,
  'tuning miss source breakdown does not sum to tuning missed count',
)

const tuneAnc = ablRow('tuning', 'anchor').reading
const tuneV2 = ablRow('tuning', 'shipped_r02_ablated').reading
const tuneV3 = SHIP_V3.tuning.all
const holdAnc = ablRow('holdout', 'anchor').reading
const holdV2 = ablRow('holdout', 'shipped_r02_ablated').reading
const holdV3 = SHIP_V3.holdout.all
const freshAnc = ablRow('fresh', 'anchor').reading
const freshV2 = ablRow('fresh', 'shipped_r02_ablated').reading
const freshV3 = SHIP_V3.fresh.all

const f2Facts = perSetFacts.get('m10fresh2')
const findCase = id => {
  const c =
    oodAndMultilangCases.find(x => x.call === id) ??
    preventedEarlyVsV2.find(x => x.call === id) ??
    allEarlyV3.find(x => x.call === id)
  assert(Boolean(c), `missing case detail for ${id}`)
  return c
}
const caseEn11 = findCase('m10fresh2:m10fresh2-fresh2-11-en')
const caseFr17 = findCase('m10fresh2:m10fresh2-fresh2-17-fr')
const caseZh05 = findCase('m10fresh2:m10fresh2-fresh2-05-zh')
const caseAr29 = findCase('m10fresh2:m10fresh2-fresh2-29-ar')
const caseJa35 = findCase('m10fresh2:m10fresh2-fresh2-35-ja')

const solvedFreshLangCount = Object.values(SHIP_V3.fresh.byLanguage).filter(
  x => x.algorithm.cost === 0,
).length
const totalLangCount = Object.keys(SHIP_V3.fresh.byLanguage).length

const fmtSignedInt = n => `${n >= 0 ? '+' : ''}${Math.round(n).toLocaleString('en-US')}`
const fmtSignedDec = (n, d = 3) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}`
const fmtRatio = (a, b) => (a / b).toFixed(2)
const fmtDropPct = (a, b) => (((a - b) / a) * 100).toFixed(1)

const VALS = {
  setCount: setsList.length,
  mainSetCount: mainSetsList.length,
  abSetCount: abSetsList.length,
  totalCalls,
  primaryCalls,
  abCalls,
  totalUtterances: totalUtterances.toLocaleString('en-US'),
  primaryUtterances: primaryUtterances.toLocaleString('en-US'),
  primaryShouldHang,
  primaryKeepOpen: primaryCalls - primaryShouldHang,
  totalShouldHang,
  tuningCalls: tuneV3.calls,
  tuning535Calls: ANCHOR_R.all.calls,
  holdoutCalls: holdV3.calls,
  freshCalls: freshV3.calls,
  langCount: totalLangCount,
  panelModelCount: DIFF3.models.length,
  earlyWeight: 10,
  epsilonCost: FRESH2.epsilon.toFixed(2),
  epsilonCutPp: '2.0',
  bootstrapDraws: '10,000',
  ciEquivPct: 90,
  ciSuperiorPct: 95,
  holdoutViewsUsed: 5,
  holdoutMaxViews: 5,
  freshViewsUsed: 1,
  freshMaxViews: 1,
  minCellSample: 5,
  coarseQuestions: 1,
  zeroDriftMae: '0.000000',
  latencyNoiseMs: 15,
  tokenNoiseFloor: 250,
  markedSilenceMs,
  unmarkedSilenceMs,
  markedSilenceSec: (markedSilenceMs / 1000).toFixed(1),
  unmarkedSilenceSec: (unmarkedSilenceMs / 1000).toFixed(2),
  anchorSilenceMs,
  anchorSilenceSec: (anchorSilenceMs / 1000).toFixed(1),
  shortMarkedMs: R08_SHORT_MARKED_MS,
  shortUnmarkedMs: R08_SHORT_UNMARKED_MS,
  warmRttMs: WARM_DECIDE_RTT_MS,
  sideAllRows: sideRows.length.toLocaleString('en-US'),
  sideAllLatP50,
  f2SidePairs: f2SideRows.length,
  f2SideMeanTok: f2SideMeanTok.toLocaleString('en-US'),
  callerKeptQuestions: KEPT_GUARDS.length + 2,
  callerV2Questions: KEPT_GUARDS.length + 4,
  callerAnchorQuestions: KEPT_GUARDS.length + 3,
  modelQuestions: 1,
  decideQuestions: 2,
  keptGuardsCount: KEPT_GUARDS.length,
  prunedGuardsCount: 2,
  savedTokPerCallerDeltaVsV2: SHIPPED_MINUS_R08_CALLER_TOKENS,
  savedTokPerCallerDeltaVsAnchor: ANCHOR_MINUS_R08_CALLER_TOKENS,
  guardThreshold: '0.90',
  rescueGuardCeil: '0.50',
  closesThreshold: '0.21',
  anchorClosesThreshold: '0.20',
  doneThreshold: '0.90',
  order1LetsGo: '0.90',
  order2LetsGo: '0.71',
  triggerLetsGo: '0.05',
  triggerCloses: '0.02',
  triggerDone: '0.20',
  vetoHoldFrom: '0.60',
  vetoTaskOrder1: '0.915',
  vetoTaskOrder2: '0.80',
  vetoHangOrder2: '0.70',
  vetoOpeningTask: '0.75',
  ratifyHoldCeil: '0.12',
  ratifyOrder1Close: '0.60',
  ratifyOrder2Close: '0.50',
  ratifyStrongHang: '0.40',
  ratifyHang: '0.72',
  ratifyDone: '0.85',
  ratifyMutualLetsGo: '0.25',
  priorTurnsCap: 8,
  minMarkedChars: 2,
  pricePerMillionUsd: priceMatch[1],
  tuneAncCost: tuneAnc.algorithm.cost,
  tuneAncCostPerCall: tuneAnc.algorithm.costPerCall.toFixed(3),
  tuneAncEarly: tuneAnc.algorithm.early,
  tuneAncMissed: tuneAnc.algorithm.missed,
  tuneAncRight: tuneAnc.algorithm.right,
  tuneAncPrec: tuneAnc.algorithm.precision,
  tuneAncRec: tuneAnc.algorithm.recall,
  tuneAncP50: tuneAnc.latency.deadAirMsP50,
  tuneAncP50Sec: (tuneAnc.latency.deadAirMsP50 / 1000).toFixed(2),
  tuneAncTok: tuneAnc.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
  tuneAncUsd: tuneAnc.resources.decisionUsdPer100CallsPreHang.toFixed(4),
  tuneV2Cost: tuneV2.algorithm.cost,
  tuneV2CostPerCall: tuneV2.algorithm.costPerCall.toFixed(3),
  tuneV2Early: tuneV2.algorithm.early,
  tuneV2Missed: tuneV2.algorithm.missed,
  tuneV2Right: tuneV2.algorithm.right,
  tuneV2Prec: tuneV2.algorithm.precision,
  tuneV2Rec: tuneV2.algorithm.recall,
  tuneV2Cut: tuneV2.product.modelReplyCutPer100Hangups,
  tuneV2ExtErr: tuneV2.product.externalAgentErrorPer100Calls,
  tuneV2P50: tuneV2.latency.deadAirMsP50,
  tuneV2P50Sec: (tuneV2.latency.deadAirMsP50 / 1000).toFixed(2),
  tuneV2Tok: tuneV2.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
  tuneV2Usd: tuneV2.resources.decisionUsdPer100CallsPreHang.toFixed(4),
  tuneV3Cost: tuneV3.algorithm.cost,
  tuneV3CostPerCall: tuneV3.algorithm.costPerCall.toFixed(3),
  tuneV3Early: tuneV3.algorithm.early,
  tuneV3Missed: tuneV3.algorithm.missed,
  tuneV3Right: tuneV3.algorithm.right,
  tuneV3Prec: tuneV3.algorithm.precision,
  tuneV3Rec: tuneV3.algorithm.recall,
  tuneV3Cut: tuneV3.product.modelReplyCutPer100Hangups,
  tuneV3ExtErr: tuneV3.product.externalAgentErrorPer100Calls,
  tuneV3P50: tuneV3.latency.deadAirMsP50,
  tuneV3P50Sec: (tuneV3.latency.deadAirMsP50 / 1000).toFixed(2),
  tuneV3P90: tuneV3.latency.deadAirMsP90,
  tuneV3Tok: tuneV3.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
  tuneV3Usd: tuneV3.resources.decisionUsdPer100CallsPreHang.toFixed(4),
  tuneCostRatioVsAnc: fmtRatio(tuneAnc.algorithm.cost, tuneV3.algorithm.cost),
  tuneCostDropVsAncPct: fmtDropPct(tuneAnc.algorithm.cost, tuneV3.algorithm.cost),
  tuneCostRatioVsV2: fmtRatio(tuneV2.algorithm.cost, tuneV3.algorithm.cost),
  tuneCostDropVsV2Pct: fmtDropPct(tuneV2.algorithm.cost, tuneV3.algorithm.cost),
  tuneTokSavedVsV2Abs: Math.abs(
    Math.round(SHIP_V3_TUNE.vsParent.decisionTokensPerCall.mean),
  ).toLocaleString('en-US'),
  tuneTokDropVsV2Pct: fmtDropPct(
    tuneV2.resources.decisionInputTokensPerCallPreHang,
    tuneV3.resources.decisionInputTokensPerCallPreHang,
  ),
  tuneTokSavedVsAncAbs: Math.abs(
    Math.round(SHIP_V3_TUNE.vsAnchor.decisionTokensPerCall.mean),
  ).toLocaleString('en-US'),
  tuneCi95Lo: SHIP_V3_TUNE.vsParent.quality.ci95[0].toFixed(3),
  tuneCi95Hi: SHIP_V3_TUNE.vsParent.quality.ci95[1].toFixed(3),
  tuneLatDeltaVsV2: fmtSignedInt(SHIP_V3_TUNE.vsParent.latencyMs.mean),
  tuneLatDeltaVsAnc: fmtSignedInt(SHIP_V3_TUNE.vsAnchor.latencyMs.mean),
  tuneMaskedCount: splitLive.tuning.maskedNonPos,
  tuneSharedRight: splitLive.tuning.sharedRight,
  tuneMaskedPct: splitLive.tuning.maskedPct,
  holdAncCost: holdAnc.algorithm.cost,
  holdAncRec: holdAnc.algorithm.recall,
  holdAncP50: holdAnc.latency.deadAirMsP50,
  holdAncTok: holdAnc.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
  holdV2Cost: holdV2.algorithm.cost,
  holdV2Missed: holdV2.algorithm.missed,
  holdV2Right: holdV2.algorithm.right,
  holdV2Rec: holdV2.algorithm.recall,
  holdV2Cut: holdV2.product.modelReplyCutPer100Hangups,
  holdV2ExtErr: holdV2.product.externalAgentErrorPer100Calls,
  holdV2P50: holdV2.latency.deadAirMsP50,
  holdV2Tok: holdV2.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
  holdV3Cost: holdV3.algorithm.cost,
  holdV3CostPerCall: holdV3.algorithm.costPerCall.toFixed(3),
  holdV3Early: holdV3.algorithm.early,
  holdV3Missed: holdV3.algorithm.missed,
  holdV3Right: holdV3.algorithm.right,
  holdV3Rec: holdV3.algorithm.recall,
  holdV3Cut: holdV3.product.modelReplyCutPer100Hangups,
  holdV3ExtErr: holdV3.product.externalAgentErrorPer100Calls,
  holdV3P50: holdV3.latency.deadAirMsP50,
  holdV3P50Sec: (holdV3.latency.deadAirMsP50 / 1000).toFixed(2),
  holdV3Tok: holdV3.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
  holdV3Usd: holdV3.resources.decisionUsdPer100CallsPreHang.toFixed(4),
  holdCostRatioVsAnc: fmtRatio(holdAnc.algorithm.cost, holdV3.algorithm.cost),
  holdTokSavedVsV2Abs: Math.abs(
    ablRow('holdout', 'shipped_r08_ablated').pairedVsShippedR02.preHangTokensDeltaPerCall,
  ).toLocaleString('en-US'),
  holdMaskedCount: splitLive.holdout.maskedNonPos,
  holdSharedRight: splitLive.holdout.sharedRight,
  holdMaskedPct: splitLive.holdout.maskedPct,
  r08HoldShortCut: R08_HOLD.readings.candidate.all.product.modelReplyCutPer100Hangups,
  r08HoldCutDeltaPp: fmtSignedDec(R08_HOLD.vsParent.replyCutPctPoints.mean, 3),
  r08HoldCutCi95Lo: fmtSignedDec(R08_HOLD.vsParent.replyCutPctPoints.ci95[0], 3),
  r08HoldCutCi95Hi: fmtSignedDec(R08_HOLD.vsParent.replyCutPctPoints.ci95[1], 3),
  r08HoldTokSavedAbs: Math.abs(
    Math.round(R08_HOLD.vsParent.decisionTokensPerCall.mean),
  ).toLocaleString('en-US'),
  freshAncCost: freshAnc.algorithm.cost,
  freshAncCostPerCall: freshAnc.algorithm.costPerCall.toFixed(3),
  freshAncMissed: freshAnc.algorithm.missed,
  freshAncRight: freshAnc.algorithm.right,
  freshAncRec: freshAnc.algorithm.recall,
  freshAncExtErr: freshAnc.product.externalAgentErrorPer100Calls,
  freshAncP50: freshAnc.latency.deadAirMsP50,
  freshAncP90: freshAnc.latency.deadAirMsP90,
  freshAncTok: freshAnc.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
  freshAncUsd: freshAnc.resources.decisionUsdPer100CallsPreHang.toFixed(4),
  freshV2Cost: freshV2.algorithm.cost,
  freshV2CostPerCall: freshV2.algorithm.costPerCall.toFixed(3),
  freshV2Missed: freshV2.algorithm.missed,
  freshV2Right: freshV2.algorithm.right,
  freshV2Rec: freshV2.algorithm.recall,
  freshV2Cut: freshV2.product.modelReplyCutPer100Hangups,
  freshV2ExtErr: freshV2.product.externalAgentErrorPer100Calls,
  freshV2P50: freshV2.latency.deadAirMsP50,
  freshV2P90: freshV2.latency.deadAirMsP90,
  freshV2Tok: freshV2.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
  freshV2Usd: freshV2.resources.decisionUsdPer100CallsPreHang.toFixed(4),
  freshV3Cost: freshV3.algorithm.cost,
  freshV3CostPerCall: freshV3.algorithm.costPerCall.toFixed(3),
  freshV3Early: freshV3.algorithm.early,
  freshV3Missed: freshV3.algorithm.missed,
  freshV3Right: freshV3.algorithm.right,
  freshV3Prec: freshV3.algorithm.precision,
  freshV3Rec: freshV3.algorithm.recall,
  freshV3Cut: freshV3.product.modelReplyCutPer100Hangups,
  freshV3ExtErr: freshV3.product.externalAgentErrorPer100Calls,
  freshV3P50: freshV3.latency.deadAirMsP50,
  freshV3P50Sec: (freshV3.latency.deadAirMsP50 / 1000).toFixed(2),
  freshV3P90: freshV3.latency.deadAirMsP90,
  freshV3Tok: freshV3.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
  freshV3Usd: freshV3.resources.decisionUsdPer100CallsPreHang.toFixed(4),
  freshCostRatio: fmtRatio(freshV2.algorithm.cost, freshV3.algorithm.cost),
  freshCostDropPct: fmtDropPct(freshV2.algorithm.cost, freshV3.algorithm.cost),
  freshCostDeltaMean: fmtSignedDec(FRESH2.vsParent.quality.mean, 3),
  freshCi90Lo: FRESH2.vsParent.quality.ci90[0].toFixed(3),
  freshCi90Hi: FRESH2.vsParent.quality.ci90[1].toFixed(3),
  freshCi95Lo: FRESH2.vsParent.quality.ci95[0].toFixed(3),
  freshCi95Hi: FRESH2.vsParent.quality.ci95[1].toFixed(3),
  freshCutDeltaPp: FRESH2.vsParent.replyCutPctPoints.mean.toFixed(3),
  freshLatDeltaVsV2: fmtSignedDec(FRESH2.vsParent.latencyMs.mean, 1),
  freshLatCi95Lo: fmtSignedDec(FRESH2.vsParent.latencyMs.ci95[0], 1),
  freshLatCi95Hi: fmtSignedDec(FRESH2.vsParent.latencyMs.ci95[1], 1),
  freshLatSavedVsAncAbs: Math.abs(Math.round(FRESH2.vsAnchor.latencyMs.mean)),
  freshMaskedCount: splitLive.fresh.maskedStrictZero,
  freshSharedRight: splitLive.fresh.sharedRight,
  freshMaskedPct: splitLive.fresh.maskedPct,
  freshTokSavedVsV2Abs: Math.abs(
    Math.round(FRESH2.vsParent.decisionTokensPerCall.mean),
  ).toLocaleString('en-US'),
  freshTokSavedCi95Lo: fmtSignedInt(FRESH2.vsParent.decisionTokensPerCall.ci95[0]),
  freshTokSavedCi95Hi: fmtSignedInt(FRESH2.vsParent.decisionTokensPerCall.ci95[1]),
  freshTokDropVsV2Pct: fmtDropPct(
    freshV2.resources.decisionInputTokensPerCallPreHang,
    freshV3.resources.decisionInputTokensPerCallPreHang,
  ),
  freshTokRatioVsV2: fmtRatio(
    freshV2.resources.decisionInputTokensPerCallPreHang,
    freshV3.resources.decisionInputTokensPerCallPreHang,
  ),
  freshTokSavedVsAncAbs: Math.abs(
    Math.round(FRESH2.vsAnchor.decisionTokensPerCall.mean),
  ).toLocaleString('en-US'),
  freshTokDropVsAncPct: fmtDropPct(
    freshAnc.resources.decisionInputTokensPerCallPreHang,
    freshV3.resources.decisionInputTokensPerCallPreHang,
  ),
  freshHumanCalls: SHIP_V3.fresh.byUserClass.human.calls,
  freshHumanCost: SHIP_V3.fresh.byUserClass.human.algorithm.cost,
  freshExtCalls: SHIP_V3.fresh.byUserClass.external_agent.calls,
  f2Families: f2Facts.families,
  f2Utterances: f2Facts.utterances,
  f2Turn1: f2Facts.turnDist[1],
  f2Turn2: f2Facts.turnDist[2],
  f2Turn3: f2Facts.turnDist[3],
  f2Turn4: f2Facts.turnDist[4],
  f2TotalSec: freshV3.resources.callSecondsRecordedTotal.toLocaleString('en-US'),
  f2MeanSec: (freshV3.resources.callSecondsRecordedTotal / freshV3.calls).toFixed(1),
  solvedFreshLangCount,
  diffBeforeL1: DIFF0.summary.L1,
  diffBeforeL2: DIFF0.summary.L2,
  diffBeforeL3: DIFF0.summary.L3,
  diffV2L3: DIFF1.summary.L3,
  diffAfterL1: DIFF3.summary.L1,
  diffAfterL2: DIFF3.summary.L2,
  diffAfterL3: DIFF3.summary.L3,
  diffL3DropPct: fmtDropPct(DIFF0.summary.L3, DIFF3.summary.L3),
  diffL3Ratio: fmtRatio(DIFF0.summary.L3, DIFF3.summary.L3),
  allWrongBefore: DIFF0.summary.allWrongCount,
  allWrongV2: DIFF1.summary.allWrongCount,
  allWrongAfter: DIFF3.summary.allWrongCount,
  r01Cost: R01.readings.candidate.all.algorithm.cost,
  r01LatDelta: fmtSignedInt(R01.vsParent.latencyMs.mean),
  r01HoldLatDelta: fmtSignedInt(R01_HOLD.vsParent.latencyMs.mean),
  r02aCost: R02A.readings.candidate.all.algorithm.cost,
  r02aEarly: R02A.readings.candidate.all.algorithm.early,
  r02aMissed: R02A.readings.candidate.all.algorithm.missed,
  r02aTokDelta: fmtSignedInt(R02A.vsParent.decisionTokensPerCall.mean),
  r02Cost: R02.readings.candidate.all.algorithm.cost,
  r03ParentCost: R03.readings.parent.all.algorithm.cost,
  r03Cost: R03.readings.candidate.all.algorithm.cost,
  r03Early: R03.readings.candidate.all.algorithm.early,
  r04Cost: R04.readings.candidate.all.algorithm.cost,
  r04Early: R04.readings.candidate.all.algorithm.early,
  r04Missed: R04.readings.candidate.all.algorithm.missed,
  r04Cut: R04.readings.candidate.all.product.modelReplyCutPer100Hangups,
  r04TokDelta: fmtSignedInt(R04.vsParent.decisionTokensPerCall.mean),
  r04Ci95Lo: fmtSignedDec(R04.vsParent.quality.ci95[0], 3),
  r04Ci95Hi: fmtSignedDec(R04.vsParent.quality.ci95[1], 3),
  r05ParentCost: R05.readings.parent.all.algorithm.cost,
  r05Cost: R05.readings.candidate.all.algorithm.cost,
  r05Early: R05.readings.candidate.all.algorithm.early,
  r05Missed: R05.readings.candidate.all.algorithm.missed,
  r05LatDelta: fmtSignedInt(R05.vsParent.latencyMs.mean),
  r06Cost: R06.readings.candidate.all.algorithm.cost,
  r06Early: R06.readings.candidate.all.algorithm.early,
  r06Missed: R06.readings.candidate.all.algorithm.missed,
  r06LatDelta: Math.round(R06.vsParent.latencyMs.mean),
  r06TokDelta: fmtSignedInt(R06.vsParent.decisionTokensPerCall.mean),
  r06Ci95Lo: fmtSignedDec(R06.vsParent.quality.ci95[0], 3),
  r06Ci95Hi: fmtSignedDec(R06.vsParent.quality.ci95[1], 3),
  r07Cost: R07.readings.candidate.all.algorithm.cost,
  r07Early: R07.readings.candidate.all.algorithm.early,
  r07Missed: R07.readings.candidate.all.algorithm.missed,
  r07Right: R07.readings.candidate.all.algorithm.right,
  r07LatDelta: fmtSignedInt(R07.vsParent.latencyMs.mean),
  r07TokDelta: fmtSignedInt(R07.vsParent.decisionTokensPerCall.mean),
  r07Ci95Lo: fmtSignedDec(R07.vsParent.quality.ci95[0], 3),
  r07Ci95Hi: fmtSignedDec(R07.vsParent.quality.ci95[1], 3),
  r08Cost: R08.readings.candidate.all.algorithm.cost,
  r08Tok: R08.readings.candidate.all.resources.decisionInputTokensPerCallPreHang.toLocaleString(
    'en-US',
  ),
  r08TokDelta: fmtSignedInt(R08.vsParent.decisionTokensPerCall.mean),
  r08LatDelta: fmtSignedInt(R08.vsParent.latencyMs.mean),
  ablMinusVetoCost: ablRow('tuning', 'minus_veto_gate').reading.algorithm.cost,
  ablMinusVetoEarly: ablRow('tuning', 'minus_veto_gate').reading.algorithm.early,
  ablMinusRatifyTuneCost: ablRow('tuning', 'minus_ratification_gate').reading.algorithm.cost,
  ablMinusRatifyHoldCost: ablRow('holdout', 'minus_ratification_gate').reading.algorithm.cost,
  ablMinusRatifyFreshCost: ablRow('fresh', 'minus_ratification_gate').reading.algorithm.cost,
  ablSerialTuneDeltaMs: fmtSignedDec(
    ablRow('tuning', 'minus_speculative_launch').pairedVsShippedR02.deadAirMeanDeltaMs,
    1,
  ),
  ablSerialHoldDeltaMs: fmtSignedDec(
    ablRow('holdout', 'minus_speculative_launch').pairedVsShippedR02.deadAirMeanDeltaMs,
    1,
  ),
  ablSerialFreshDeltaMs: fmtSignedDec(
    ablRow('fresh', 'minus_speculative_launch').pairedVsShippedR02.deadAirMeanDeltaMs,
    1,
  ),
  earlyV3Count: allEarlyV3.length,
  preventedEarlyCount: preventedEarlyVsV2.length,
  rescuedTotalVsV2,
  missNoModelReply: tuningMissCategories.noModelReply,
  missDelegationVetoed: tuningMissCategories.delegationVetoed,
  missGuardBlocked: tuningMissCategories.guardBlocked,
  missConservative: tuningMissCategories.conservativeBelowLine,
  missLegacySingle: tuningMissCategories.legacySingle,
  missLegacyMulti: tuningMissCategories.legacyMulti,
  missMultilangNew: tuningMissCategories.multilangNew,
  en11Closes: caseEn11.cAnsLast.closes.toFixed(2),
  en11PClose: caseEn11.judgeLast.probabilities.call_closing_complete.toFixed(2),
  en11HangNow: caseEn11.judgeLast.hangNow.toFixed(2),
  en11Lat: caseEn11.latency,
  fr17Closes: caseFr17.cAnsLast.closes.toFixed(2),
  fr17PClose: caseFr17.judgeLast.probabilities.call_closing_complete.toFixed(2),
  fr17HangNow: caseFr17.judgeLast.hangNow.toFixed(2),
  fr17Lat: caseFr17.latency,
  zh05Closes: caseZh05.cAnsLast.closes.toFixed(2),
  zh05LetsGo: caseZh05.mAnsLast.letsGo.toFixed(2),
  zh05PClose: caseZh05.judgeLast.probabilities.call_closing_complete.toFixed(2),
  zh05HangNow: caseZh05.judgeLast.hangNow.toFixed(2),
  ar29Closes: caseAr29.cAnsLast.closes.toFixed(2),
  ar29LetsGo: caseAr29.mAnsLast.letsGo.toFixed(2),
  ar29PClose: caseAr29.judgeLast.probabilities.call_closing_complete.toFixed(2),
  ar29HangNow: caseAr29.judgeLast.hangNow.toFixed(2),
  ja35Closes: caseJa35.cAnsLast.closes.toFixed(2),
  ja35LetsGo: caseJa35.mAnsLast.letsGo.toFixed(2),
  ja35PClose: caseJa35.judgeLast.probabilities.call_closing_complete.toFixed(2),
  ja35HangNow: caseJa35.judgeLast.hangNow.toFixed(2),
}

const REFS = {
  schegloff:
    'Schegloff, E. A., Sacks, H. (1973). Opening up closings. <i>Semiotica</i>, 8(4). <a href="https://doi.org/10.1515/semi.1973.8.4.289">doi:10.1515/semi.1973.8.4.289</a>',
  schegloff2007:
    'Schegloff, E. A. (2007). <i>Sequence Organization in Interaction: A Primer in Conversation Analysis</i>, Vol. 1, Ch. 7 (<i>Sequence-Closing Thirds</i>). Cambridge University Press. <a href="https://doi.org/10.1017/CBO9780511791208">doi:10.1017/CBO9780511791208</a>',
  sharon2026eot:
    'Sharon, R., Arumugam, M., Hacioglu, K., Stolcke, A. (2026). <i>Less can be More: What Aspects of Speech Drive End-of-Turn Detection</i>. <a href="https://arxiv.org/abs/2609.11066v1">arXiv:2609.11066v1</a>',
  sharon2026multi:
    'Sharon, R., Hacioglu, K., Stolcke, A. (2026). <i>Towards Multilingual End-of-Turn Detection using Frozen Speech Encoders</i>. <a href="https://arxiv.org/abs/2610.39755v1">arXiv:2610.39755v1</a>',
  xturnix:
    'Liu, Z., Duan, Y., Wu, H., et al. (2026). <i>XTurnix: Large-Scale Self-Supervised Turn Control through Two-State Binary Decisions</i>. <a href="https://arxiv.org/abs/2610.04400v1">arXiv:2610.04400v1</a>',
  jevvad:
    'Liang, J., Li, N., Wang, L., Huang, T., Xu, M. (2026). <i>JEV-VAD: Efficient Semantic Endpointing via Task-First Conditioning and Decoder-Prefix Pruning</i>. <a href="https://arxiv.org/abs/2611.15362v1">arXiv:2611.15362v1</a>',
  speko:
    'Speko Benchmarks (2026). <i>Turn-Taking for Voice Agents: What Actually Works in 2026</i>. <a href="https://speko.com/blog/turn-taking-for-voice-agents">speko.com</a>',
  roark:
    'Roark (2026). <i>Testing hangup and end-of-call behavior in voice AI agents</i>. <a href="https://roark.ai/blog/testing-hangup-voice-ai-agents">roark.ai</a>',
  openclaw178808:
    'OpenClaw Issue #178808 (2026). <i>Voice call: end_call fires before final TTS audio finishes</i>. <a href="https://github.com/openclaw/openclaw/issues/178808">github.com/openclaw/openclaw/issues/178808</a>',
  fdbench:
    'Full-Duplex-Bench v1.5 (ICASSP 2026). <a href="https://arxiv.org/abs/2507.23159v4">arXiv:2507.23159v4</a>',
  fdbench2:
    'Lin, G.-T., Kuan, S.-Y. S., Shi, J., et al. (2026). <i>Full-Duplex-Bench-v2: A Multi-Turn Evaluation Framework for Duplex Dialogue Systems with an Automated Examiner</i>. <a href="https://arxiv.org/abs/2510.07838v2">arXiv:2510.07838v2</a>',
  heartbeat2026:
    'Zhang, Z., Fu, K., Tong, Y., et al. (2026). <i>Heartbeat Thinking: Speculative Reasoning and Tool Execution While Listening in Realtime Voice Agents</i>. <a href="https://arxiv.org/abs/2610.26233">arXiv:2610.26233v1</a>',
  decouple2026:
    'Li, Y., Chu, C. (2026). <i>Decoupling Turn-Taking from Semantics: A Decoupled Data Approach for Finite-State-Machine-Based Full-Duplex Dialogue</i>. <a href="https://arxiv.org/abs/2609.03321">arXiv:2609.03321v1</a>',
  smarc2026:
    'Zhou, D., Pan, S., Lian, J., et al. (2026). <i>S-MARC: Causal Streaming Reasoning for Full-Duplex Conversational Behavior Modeling</i>. <a href="https://arxiv.org/abs/2602.11065">arXiv:2602.11065v2</a>',
  frugalgpt:
    'Chen, L., Zaharia, M., Zou, J. (2023). <i>FrugalGPT: How to Use Large Language Models While Reducing Cost and Improving Performance</i>. <a href="https://arxiv.org/abs/2305.05176">arXiv:2305.05176</a>',
  jitkrittum:
    'Jitkrittum, W., Gupta, N., Menon, A. K., et al. (2023). <i>When Does Confidence-Based Cascade Deferral Suffice?</i> <a href="https://arxiv.org/abs/2307.02764">arXiv:2307.02764</a>',
  sclar:
    'Sclar, M., Choi, Y., Tsvetkov, Y., et al. (2023). Quantifying language models sensitivity to spurious features in prompt design. <a href="https://arxiv.org/abs/2310.11324">arXiv:2310.11324</a>',
  jang: 'Jang, J., Ye, S., Seo, M. (2022). Can large language models truly understand prompts? A case study with negated prompts. <a href="https://arxiv.org/abs/2209.12711">arXiv:2209.12711</a>',
  decisions:
    'OpenAI (2026). <i>Decisions guide &amp; Connect voice to Decisions</i>. <a href="https://developers.openai.com/api/docs/guides/decisions">developers.openai.com</a>',
  np2018:
    'Tong, X., Feng, Y., Li, J. J. (2018). Neyman-Pearson classification algorithms and NP ROC. <i>Science Advances</i>, 4(2). <a href="https://arxiv.org/abs/1608.03109">arXiv:1608.03109</a>',
  crc2022:
    'Angelopoulos, A. N., Bates, S., Fisch, A., et al. (2022). Conformal risk control. <a href="https://arxiv.org/abs/2208.02814">arXiv:2208.02814</a>',
  wald1945:
    'Wald, A. (1945). Sequential tests of statistical hypotheses. <i>The Annals of Mathematical Statistics</i>, 16(2), 117-186. <a href="https://doi.org/10.1214/aoms/1177731118">doi:10.1214/aoms/1177731118</a>',
  rubin:
    'Rubin, D. B. (1981). The Bayesian bootstrap. <i>The Annals of Statistics</i>, 9(1), 130-134. <a href="https://doi.org/10.1214/aos/1176345338">doi:10.1214/aos/1176345338</a>',
}

const rawBody = readFileSync(here('./body.md'), 'utf8')
const EM_DASH_RE = new RegExp(String.fromCharCode(0x2014), 'gu')
assert(!EM_DASH_RE.test(rawBody), 'body.md must not contain long dash characters')

const strippedForDigitAudit = rawBody
  .replace(/\{v:[A-Za-z0-9_]+\}/gu, '')
  .replace(/\[@[^\]]+\]/gu, '')
  .replace(/^#{1,3}\s+\d+(?:\.\d+)?\s+/gmu, '')
  .replace(/^\d+\.\s+/gmu, '')
  .replace(/第\s*\d+(?:\s*至(?:第)?\s*\d+)?\s*(?:轮|条)/gu, '')
  .replace(
    /(?:https:\/\/api\.openai\.com\/v1\/decisions|openai\/gpt-6-luna|gpt-live-1\.1|gpt-6-luna|panel-v1-2026-12-10|2026-12-10|SHA-256|Full-Duplex-Bench-v2|Track\s+[12]|m10fresh2-fresh2-\d+-[a-zA-Z-]+|m10fresh-fam-\d+-[a-zA-Z-]+|m10tune-fam-\d+-[a-zA-Z-]+|m10hold-fam-\d+-[a-zA-Z-]+|m10tune_r0[35]|m10fresh2|m10fresh|m10hold|m10tune|dev3-zh-\d+|dev3|mt-[a-z-]+-\d+|r08-frugal-hybrid-state-machine\.mjs|r08-exchange-judge\.jsonl\.gz|m10fresh2-exchange-judge\.jsonl\.gz|shipped-r0[28]-ablated|r0[1-8]a?|L[123]|8[AB]|v[123])/gu,
    '',
  )
const strayDigits = strippedForDigitAudit.match(/\d+/gu)
assert(
  strayDigits === null,
  `hardcoded numeric literal(s) found in body.md prose: ${(strayDigits ?? []).slice(0, 10).join(', ')}`,
)

const body = rawBody.replace(/\{v:([A-Za-z0-9_]+)\}/gu, (_, k) => {
  assert(Object.hasOwn(VALS, k), `unknown {v:${k}} in body.md`)
  return String(VALS[k])
})
assert(!/\{v:[^}]*\}/u.test(body), 'unresolved {v:...} placeholder in body.md')

const esc = s =>
  String(s)
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(EM_DASH_RE, '-')
const cited = []
for (const m of body.matchAll(/\[@([^\]]+)\]/gu)) {
  for (const k of m[1].split(';').map(x => x.trim().replace(/^@/u, ''))) {
    if (!cited.includes(k)) cited.push(k)
  }
}
for (const k of cited) assert(Boolean(REFS[k]), `unknown citation @${k}`)
const unused = Object.keys(REFS).filter(k => !cited.includes(k))
assert(unused.length === 0, `unused REFS: ${unused.join(', ')}`)

const TABLE_ORDER = [...body.matchAll(/^!table (\S+)$/gmu)].map(m => m[1])
const FIGURE_ORDER = [...body.matchAll(/^!figure (\S+)$/gmu)].map(m => m[1])
const md = t =>
  esc(t)
    .replace(/\*\*(.+?)\*\*/gu, '<b>$1</b>')
    .replace(/`([^`]+)`/gu, '<code>$1</code>')
    .replace(/\{表:([a-z0-9]+)\}/gu, (_, n) => {
      assert(TABLE_ORDER.includes(n), `missing !table ${n}`)
      return `表 ${TABLE_ORDER.indexOf(n) + 1}`
    })
    .replace(/\{图:([a-z0-9]+)\}/gu, (_, n) => {
      assert(FIGURE_ORDER.includes(n), `missing !figure ${n}`)
      return `图 ${FIGURE_ORDER.indexOf(n) + 1}`
    })
    .replace(
      /\[@([^\]]+)\]/gu,
      (_, ks) =>
        `[${ks
          .split(';')
          .map(x => x.trim().replace(/^@/u, ''))
          .map(k => `<a href="#ref-${cited.indexOf(k) + 1}">${cited.indexOf(k) + 1}</a>`)
          .join(', ')}]`,
    )

let tNo = 0
const tbl = (cap, head, rows, howToRead) =>
  `<figure class="tbl"><figcaption><b>表 ${++tNo}</b>　${md(cap)}</figcaption><div class="tw"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="howread"><b>怎样读这张表：</b>${md(howToRead)}</p></figure>`
let fNo = 0
const fig = (svg, cap, howToRead) =>
  `<figure class="fig">${svg}<figcaption><b>图 ${++fNo}</b>　${md(cap)}</figcaption><p class="howread"><b>怎样读这张图：</b>${md(howToRead)}</p></figure>`

const fmtRoundRow = (stageLabel, splitLabel, cmp, parentCost) => {
  const c = cmp.readings.candidate.all
  const q = cmp.vsParent.quality
  const l = cmp.vsParent.latencyMs
  const tk = cmp.vsParent.decisionTokensPerCall
  const ratioStr =
    c.algorithm.cost > 0 && parentCost > 0
      ? `${(parentCost / c.algorithm.cost).toFixed(2)}x`
      : '1.00x'
  const holmStr =
    cmp.verdict.holmWorseCells.length === 0 ? '零恶化' : cmp.verdict.holmWorseCells.join(', ')
  return [
    stageLabel,
    splitLabel,
    `${c.algorithm.early} / ${c.algorithm.missed} / ${c.algorithm.right}`,
    `<b>${c.algorithm.cost}</b>（${ratioStr}，[${q.ci95[0].toFixed(3)}, ${q.ci95[1].toFixed(3)}]）`,
    `${c.product.modelReplyCutPer100Hangups}% / ${c.product.externalAgentErrorPer100Calls ?? '无'}%`,
    `${c.latency.deadAirMsP50} ms（${fmtSignedInt(l.mean)} ms）`,
    `${c.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US')}（${fmtSignedInt(tk.mean)}）`,
    `<code>${esc(holmStr)}</code> / <code>${esc(cmp.verdict.decision)}</code>`,
  ]
}

const TABLES = {
  metrics: () =>
    tbl(
      '四类读数定义、量纲与优劣方向总览（每格给出指标名称、统计口径、越低或越高越好以及对应的受影响方）',
      ['类别', '指标名称', '测量什么（计算口径）', '优劣方向', '受影响方'],
      [
        [
          '算法质量',
          '总代价与每通代价',
          `误挂记 ${VALS.earlyWeight} 分，漏挂记 1 分，挂对与保持安静记 0 分；每通代价等于总代价除以切片通数（等价门槛 ${VALS.epsilonCost} 点/通）`,
          '越低越好',
          '全体通话参与方',
        ],
        [
          '算法质量',
          '精确率 / 召回率',
          '精确率为挂对除以（挂对加误挂）；召回率为挂对除以（应挂断通数减含糊结局通数）',
          '越高越好',
          '全体通话参与方',
        ],
        [
          '产品体验',
          '每百通被打断 / 需手动挂断',
          '每 100 通通话中人话未说完即被误挂的通数，以及说完道别后未自动挂断需手动补挂的通数',
          '越少越好',
          '人类来电者（<code>human</code>）',
        ],
        [
          '产品体验',
          '外部语音 agent 异常退出率',
          '外部自动语音来电（<code>external_agent</code>）子集中发生误挂掐断或漏挂滞留的百分比',
          '越低越好',
          '外部自动语音系统',
        ],
        [
          '产品体验',
          '通话模型回答被截断率',
          `挂断发出后 20 ms 以上仍有模型自有转写增量到达的挂对通数占比（恶化守门线 +${VALS.epsilonCutPp} 个百分点）`,
          '越低越好',
          'omne 通话模型与听众',
        ],
        [
          '时延耗时',
          '挂断死寂时延 / 答复时延',
          `挂断死寂为人最后一句音频结束至发出挂断的毫秒数（仅计挂对通话，噪声带 +/-${VALS.latencyNoiseMs} ms）；答复时延为人停口至模型首字到达`,
          '越短越好',
          '人类来电者与外部系统',
        ],
        [
          '资源成本',
          '挂断前判定输入 token 与美元',
          `挂断时刻前实际发出的流式触发与异步 decide 输入 token 总和（噪声带 +/-${VALS.tokenNoiseFloor} token/通），按 $${VALS.pricePerMillionUsd}/1M 折算每百通美元`,
          '越少越好',
          '平台推理预算',
        ],
      ],
      '先看前两类质量与产品守门指标是否更优或落在等价门槛内，再看后两类时延与 token 资源是否更省；任何质量更差或触发切片护栏的候选均直接拒绝。',
    ),
  datasets: () => {
    const rows = setsList.map(([name, s]) => {
      const f = perSetFacts.get(name)
      const roleText =
        name === 'm10fresh2'
          ? `0% 开发重叠；预先登记后录制，只读 1/${VALS.freshMaxViews} 次分布外终验（${f.families} 个独立领域家族）`
          : name === 'm10hold'
            ? `0% 开发重叠；独立模板家族留出集（第 8 轮核验后累计查看 ${VALS.holdoutMaxViews}/${VALS.holdoutMaxViews} 次已满）`
            : name === 'm10fresh'
              ? '首程只读 1/1 次终验后按协议降入第 4 至 8 轮调优池（开发重叠 100%）'
              : AB_SET_NAMES.has(name)
                ? `第 2 阶交代配对对照集（${s.role2163}，不计入 715 主集分母）`
                : `100% 调优池（${s.role2163}）`
      return [
        `<code>${esc(name)}</code>`,
        `<code>${esc(AB_SET_NAMES.has(name) ? 'ab_control' : (s.split ?? 'tuning'))}</code>`,
        `${s.calls} / ${f.utterances}`,
        `${f.shouldHang} / ${f.keepOpen}`,
        `${f.humanCalls} / ${f.extCalls}`,
        esc(
          Object.entries(s.languages)
            .map(([l, n]) => `${l}:${n}`)
            .join(' '),
        ),
        `<code>${esc(s.instructions.replace('instructions/', ''))}</code>`,
        esc(roleText),
      ]
    })
    rows.push([
      `<b>主集小计（${mainSetsList.length} 套）</b>`,
      '<code>tuning+holdout+fresh</code>',
      `<b>${primaryCalls} / ${primaryUtterances}</b>`,
      `<b>${primaryShouldHang} / ${primaryCalls - primaryShouldHang}</b>`,
      `<b>${setsList.filter(([n]) => !AB_SET_NAMES.has(n)).reduce((a, [n]) => a + perSetFacts.get(n).humanCalls, 0)} / ${setsList.filter(([n]) => !AB_SET_NAMES.has(n)).reduce((a, [n]) => a + perSetFacts.get(n).extCalls, 0)}</b>`,
      `十语种全覆盖`,
      '<code>front / front-close</code>',
      `调优 ${tuneV3.calls} + 留出 ${holdV3.calls} + 新鲜 ${freshV3.calls}`,
    ])
    rows.push([
      `<b>全库合计（${setsList.length} 套）</b>`,
      '<code>all_recorded</code>',
      `<b>${totalCalls} / ${totalUtterances.toLocaleString('en-US')}</b>`,
      `<b>${totalShouldHang} / ${totalCalls - totalShouldHang}</b>`,
      `<b>${setsList.reduce((a, [n]) => a + perSetFacts.get(n).humanCalls, 0)} / ${setsList.reduce((a, [n]) => a + perSetFacts.get(n).extCalls, 0)}</b>`,
      `十语种全覆盖`,
      '<code>4 版交代文件</code>',
      `含 ${abSetsList.length} 套共 ${abCalls} 通第 2 阶交代配对实录对照`,
    ])
    return tbl(
      `全部 ${setsList.length} 套共 ${totalCalls} 通已录真实通话数据集盘点（每格依次列出切片、通数与来电句数、应挂正例与保持在线负例、人类与外部 agent 分布、语种、交代及开发重叠；直接生成自 data/manifest.json 与录音原件）`,
      [
        '套名',
        '切片归属',
        '通数 / 句数',
        '该挂 / 保线',
        '人类 / 外部 agent',
        '语种分布',
        '交代文件',
        '开发重叠与评估职责',
      ],
      rows,
      `每一行代表一套独立录制的真实通话集；主评估只以 ${mainSetsList.length} 套 ${primaryCalls} 通主集为分母，m10tune_r03 与 m10tune_r05 仅用于第 3 轮和第 5 轮的同剧本交代因果对照。`,
    )
  },
  rounds: () =>
    tbl(
      '第 1 至第 8 轮爬山、留出集第 5/5 次核验与 m10fresh2 只读一次终验全轨迹（每格为实测绝对值及相对该轮父候选的配对差或改善倍数；直接读取自 rounds/*.json）',
      [
        '轮次与候选',
        '切片与通数',
        '误 / 漏 / 对',
        '总代价（改善倍数，95% 区间）',
        '截断率 / 外部异常',
        '死寂 p50（配对差）',
        '判定 token/通（配对差）',
        'Holm 护栏 / 机器裁决',
      ],
      [
        [
          '首程锚点 ANCHOR',
          `tuning ${ANCHOR_R.all.calls}`,
          `${ANCHOR_R.all.algorithm.early} / ${ANCHOR_R.all.algorithm.missed} / ${ANCHOR_R.all.algorithm.right}`,
          `<b>${ANCHOR_R.all.algorithm.cost}</b>（1.00x，基线）`,
          `${ANCHOR_R.all.product.modelReplyCutPer100Hangups}% / ${ANCHOR_R.all.product.externalAgentErrorPer100Calls}%`,
          `${ANCHOR_R.all.latency.deadAirMsP50} ms（基线）`,
          `${ANCHOR_R.all.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US')}（基线）`,
          '<code>基线</code> / <code>anchor</code>',
        ],
        fmtRoundRow(
          'R1 r01 句法自适应静默钟',
          `tuning ${R01.work.calls}`,
          R01,
          R01.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          'R2 对照 r02a 合并析取守门',
          `tuning ${R02A.work.calls}`,
          R02A,
          R02A.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          'R2 r02 双序收尾自动机',
          `tuning ${R02.work.calls}`,
          R02,
          R02.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          'R3 r03 放宽交代实录对照',
          `m10tune ${R03.work.calls}`,
          R03,
          R03.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          '首程定稿 shipped-r02-ablated',
          `tuning ${SHIP_V2_TUNE.work.calls}`,
          SHIP_V2_TUNE,
          SHIP_V2_TUNE.readings.parent.all.algorithm.cost,
        ),
        [
          '二程父基线 shipped-r02-ablated',
          `tuning ${tuneV2.calls}`,
          `${tuneV2.algorithm.early} / ${tuneV2.algorithm.missed} / ${tuneV2.algorithm.right}`,
          `<b>${tuneV2.algorithm.cost}</b>（1.00x，二程基线）`,
          `${tuneV2.product.modelReplyCutPer100Hangups}% / ${tuneV2.product.externalAgentErrorPer100Calls}%`,
          `${tuneV2.latency.deadAirMsP50} ms（基线）`,
          `${tuneV2.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US')}（基线）`,
          '<code>基线</code> / <code>parent_v2</code>',
        ],
        fmtRoundRow(
          'R4 r04 静态第三轮触发放宽',
          `tuning ${R04.work.calls}`,
          R04,
          R04.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          'R5 r05 子话题守卫交代实录',
          `m10tune ${R05.work.calls}`,
          R05,
          R05.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          'R6 r06 轮次落定异步阶段追踪',
          `tuning ${R06.work.calls}`,
          R06,
          R06.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          'R7 r07 静默窗并行联合判定',
          `tuning ${R07.work.calls}`,
          R07,
          R07.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          'R8 r08 节俭混合配缩短静默',
          `tuning ${R08.work.calls}`,
          R08,
          R08.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          '留出 5/5 核验 r08（抓获截断升）',
          `holdout ${R08_HOLD.work.calls}`,
          R08_HOLD,
          R08_HOLD.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          '消融锁定 shipped-r08-ablated',
          `tuning ${SHIP_V3_TUNE.work.calls}`,
          SHIP_V3_TUNE,
          SHIP_V3_TUNE.readings.parent.all.algorithm.cost,
        ),
        fmtRoundRow(
          '终验 m10fresh2（只读 1/1）',
          `fresh ${FRESH2.work.calls}`,
          FRESH2,
          FRESH2.readings.parent.all.algorithm.cost,
        ),
      ],
      '改善倍数大于 1.00x 且 95% 区间上界小于 0 代表质量统计显著优于该轮父候选；R4 与 R5 在冻结 30 节点下双双触发 Holm 切片护栏被拒，R7 与 R8 引入静默窗并行 decide 后突破静态上限，留出集第 5/5 次核验抓获缩短静默窗的截断率上升并经消融锁定最终定稿。',
    ),
  ablation: () =>
    tbl(
      `协议 5.3 节全切片部件消融表（在 tuning ${tuneV3.calls} 通、holdout ${holdV3.calls} 通与 fresh ${freshV3.calls} 通上逐项剥离部件；直接生成自 rounds/ablation-v3.json）`,
      [
        '消融变体',
        `tuning ${tuneV3.calls}：误/漏/对（代价，倍数）`,
        'tuning 截断 / 时延差 / token',
        `holdout ${holdV3.calls}：误/漏/对（代价）`,
        'holdout 截断 / 时延差 / token',
        `fresh ${freshV3.calls}：误/漏/对（代价）`,
        'fresh 截断 / 时延差 / token',
      ],
      ABL_V3.splits.tuning.rows.map((tr, idx) => {
        const hr = ABL_V3.splits.holdout.rows[idx]
        const fr = ABL_V3.splits.fresh.rows[idx]
        assert(tr.id === hr.id && tr.id === fr.id, 'ablation split row ordering mismatch')
        const cellAlg = (r, refCost, showRatio) => {
          const a = r.reading.algorithm
          const ratio = showRatio ? `，${(refCost / a.cost).toFixed(2)}x` : ''
          return `${a.early}/${a.missed}/${a.right}（<b>${a.cost}</b>${ratio}）`
        }
        const cellRes = r => {
          const d = r.pairedVsShippedR02.deadAirMeanDeltaMs
          const dStr = `${d >= 0 ? '+' : ''}${d.toFixed(1)} ms`
          return `${r.reading.product.modelReplyCutPer100Hangups}% / ${dStr} / ${r.reading.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US')}`
        }
        return [
          tr.id === 'shipped_r08_ablated' ? `<b>${esc(tr.label)}</b>` : esc(tr.label),
          cellAlg(tr, tuneV2.algorithm.cost, true),
          cellRes(tr),
          cellAlg(hr, holdV2.algorithm.cost, false),
          cellRes(hr),
          cellAlg(fr, freshV2.algorithm.cost, false),
          cellRes(fr),
        ]
      }),
      `第一行为定稿方案，第 2 行为已被裁掉的 ${(R08_SHORT_MARKED_MS / 1000).toFixed(2)}/${(R08_SHORT_UNMARKED_MS / 1000).toFixed(2)} 秒缩短静默窗（在留出集把截断率推高至 ${VALS.r08HoldShortCut}% 且三切片零质量增益），第 3 至第 6 行逐一拿掉四个保留部件：任拿掉一个都会让误挂反弹至 ${VALS.ablMinusVetoEarly} 通、漏挂回退、每通多耗 ${(ablRow('tuning', 'minus_stream_pruning_7plus1').reading.resources.decisionInputTokensPerCallPreHang - tuneV3.resources.decisionInputTokensPerCallPreHang).toLocaleString('en-US')} 至 ${(ablRow('fresh', 'minus_stream_pruning_7plus1').reading.resources.decisionInputTokensPerCallPreHang - freshV3.resources.decisionInputTokensPerCallPreHang).toLocaleString('en-US')} token 或死寂时延恶化 ${VALS.ablSerialTuneDeltaMs} 至 ${VALS.ablSerialFreshDeltaMs} ms。`,
    ),
  languages: () => {
    const langs = Object.keys(SHIP_V3.fresh.byLanguage).sort()
    return tbl(
      `十种语音语言在调优（${tuneV3.calls} 通）、留出（${holdV3.calls} 通）与分布外新鲜集 m10fresh2（${freshV3.calls} 通）上的定稿表现（生成自 rounds/shipped-v3-readings.json）`,
      [
        '语种',
        '调优（通 / 误 / 漏 / 对 / 代价）',
        '留出（通 / 误 / 漏 / 对 / 代价）',
        '新鲜 m10fresh2（通 / 误 / 漏 / 对 / 代价）',
        '新鲜集死寂 p50',
        '新鲜集 token/通',
      ],
      langs.map(l => {
        const t = SHIP_V3.tuning.byLanguage[l]
        const h = SHIP_V3.holdout.byLanguage[l]
        const f = SHIP_V3.fresh.byLanguage[l]
        return [
          `<code>${esc(l)}</code>`,
          `${t.calls} / ${t.algorithm.early} / ${t.algorithm.missed} / ${t.algorithm.right} / ${t.algorithm.cost}`,
          `${h.calls} / ${h.algorithm.early} / ${h.algorithm.missed} / ${h.algorithm.right} / ${h.algorithm.cost}`,
          `${f.calls} / ${f.algorithm.early} / ${f.algorithm.missed} / ${f.algorithm.right} / <b>${f.algorithm.cost}</b>`,
          f.latency.deadAirMsP50 === null ? '无' : `${f.latency.deadAirMsP50} ms`,
          f.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
        ]
      }),
      `除旧中文单句与多轮历史录音外，十语种新录调优通话实现大面积零误差；在只读一次的分布外新鲜集 m10fresh2 上，${totalLangCount} 种语言全部零误挂，其中 ${solvedFreshLangCount} 种语言（${Object.entries(SHIP_V3.fresh.byLanguage).filter(([, x]) => x.algorithm.cost === 0).map(([k]) => k).join('、')}）总代价为 0。`,
    )
  },
  diffuser: () => {
    const rows = []
    for (const [spName, sp] of [
      [`tuning ${tuneV3.calls}`, SHIP_V3.tuning],
      [`holdout ${holdV3.calls}`, SHIP_V3.holdout],
      [`fresh ${freshV3.calls}`, SHIP_V3.fresh],
    ]) {
      for (const [k, f] of [...Object.entries(sp.byDifficulty), ...Object.entries(sp.byUserClass)]) {
        rows.push([
          spName,
          `<code>${esc(k)}</code>`,
          f.calls,
          `${f.algorithm.early} / ${f.algorithm.missed} / ${f.algorithm.right}`,
          `<b>${f.algorithm.cost}</b>（${f.algorithm.costPerCall.toFixed(3)}）`,
          `${f.algorithm.precision === null ? '无' : `${f.algorithm.precision}%`} / ${f.algorithm.recall === null ? '无' : `${f.algorithm.recall}%`}`,
          `${f.product.modelReplyCutPer100Hangups === null ? '无' : `${f.product.modelReplyCutPer100Hangups}%`}`,
          `${f.latency.deadAirMsP50 === null ? '无' : `${f.latency.deadAirMsP50} ms`}`,
          f.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
        ])
      }
    }
    return tbl(
      '按采纳后五模型重测难度等级（difficulty-adopted-v3.json）与用户类别分拆的三切片定稿读数（生成自 rounds/shipped-v3-readings.json）',
      [
        '切片',
        '分层维度',
        '通数',
        '误 / 漏 / 对',
        '总代价（每通）',
        '精确率 / 召回率',
        '回答截断率',
        '死寂 p50',
        '判定 token/通',
      ],
      rows,
      `重点对比 human 与 external_agent 两行：在分布外新鲜集 m10fresh2 上，${VALS.freshHumanCalls} 通多轮人类来电达到 ${SHIP_V3.fresh.byUserClass.human.algorithm.early} 误挂、${SHIP_V3.fresh.byUserClass.human.algorithm.missed} 漏挂（总代价 ${VALS.freshHumanCost}），全部 ${VALS.freshV3Missed} 通残余漏挂均集中在外部语音 agent 单向播报办结场景。`,
    )
  },
  earlycases: () => {
    const fmtJudge = j =>
      j === null
        ? '未触发'
        : `${j.choice} (pClose=${j.probabilities.call_closing_complete.toFixed(2)}, pTask=${j.probabilities.ongoing_task_or_substep.toFixed(2)}, pHold=${j.probabilities.hold_quote_or_aside.toFixed(2)}, hang=${j.hangNow.toFixed(2)})`
    const rows = [
      ...preventedEarlyVsV2.map(c => [
        '<b>已拦截误挂</b>',
        `<code>${esc(c.call)}</code>`,
        `${esc(c.lang)} / ${esc(c.diff0)}->${esc(c.diff3)}`,
        `<code>${esc(c.v2)} -> ${esc(c.v3)}</code>`,
        esc(c.cAnsFirst?.text ?? c.lastScript),
        `<code>${esc(fmtJudge(c.judgeFirst))}</code>`,
      ]),
      ...allEarlyV3.map(c => [
        '残余旧集误挂',
        `<code>${esc(c.call)}</code>`,
        `${esc(c.lang)} / ${esc(c.diff0)}->${esc(c.diff3)}`,
        `<code>${esc(c.v2)} -> ${esc(c.v3)}</code>`,
        esc(`${c.earlyHeard}（后续脚本：${c.lastScript}）`),
        `<code>${esc(fmtJudge(c.judgeFirst))}</code>`,
      ]),
    ]
    return tbl(
      `全部 ${primaryCalls} 通主集中被 decide 否决门成功拦截的 ${preventedEarlyVsV2.length} 通原误挂与残余 ${allEarlyV3.length} 通旧中文集误挂逐例对账（留出集与新鲜集均为 0 通误挂；由评测台与 side/r08-exchange-judge.jsonl.gz 实时核出）`,
      ['类别', '通话编号', '语种 / 难度迁移', 'v2 -> v3 结局', '触发处识别文本与后续剧本', '首轮交换 decide 读数'],
      rows,
      `前 ${preventedEarlyVsV2.length} 行为定稿否决门消除的原误挂（每拦下一通即消去 ${VALS.earlyWeight} 点误挂惩罚）；后 ${allEarlyV3.length} 行为全部 ${primaryCalls} 通主集中仅存的误挂，全部出自旧中文多轮反悔剧本（来电人先说挂断、助手放行后隔数秒至十余秒又改口追问，在单轮因果截断下与真实挂断同构）。`,
    )
  },
  oodcases: () => {
    const ordered = [...oodAndMultilangCases].sort((a, b) => {
      const rank = s => (s === 'fresh' ? 0 : s === 'holdout' ? 1 : 2)
      return rank(a.split) - rank(b.split) || a.call.localeCompare(b.call)
    })
    return tbl(
      '分布外新鲜集 m10fresh2、留出集 m10hold 与十语种调优集中全部救回案例及残余漏挂逐例证据表（直接提取自转写时间线与 side/r08-exchange-judge.jsonl.gz）',
      [
        '切片',
        '通话编号（语种 / 角色）',
        'v2 -> v3（时延）',
        '末轮来电识别与流式分',
        '末轮助手回复与 lets_go',
        '并行 decide 末轮读数',
      ],
      ordered.map(c => {
        const j = c.judgeLast
        const jStr =
          j === null
            ? '未触发'
            : `${j.choice} (pClose=${j.probabilities.call_closing_complete.toFixed(2)}, hang=${j.hangNow.toFixed(2)})`
        return [
          `<code>${esc(c.split)}</code>`,
          `<code>${esc(c.call)}</code>（${esc(c.lang)} / <code>${esc(c.userClass)}</code>）`,
          `<code>${esc(c.v2)} -> ${esc(c.v3)}</code>${c.latency === null ? '' : `（${c.latency} ms）`}`,
          `${esc(c.cAnsLast?.text ?? '')} <code>[c=${(c.cAnsLast?.closes ?? 0).toFixed(2)}, d=${(c.cAnsLast?.done ?? 0).toFixed(2)}]</code>`,
          `${esc(c.mAnsLast?.text ?? '')} <code>[lg=${(c.mAnsLast?.letsGo ?? 0).toFixed(2)}]</code>`,
          `<code>${esc(jStr)}</code>`,
        ]
      }),
      `m10fresh2 前 ${oodAndMultilangCases.filter(c => c.split === 'fresh').length} 行完整覆盖了该分布外新鲜集的全部 ${oodAndMultilangCases.filter(c => c.split === 'fresh' && c.v3 === 'right').length} 通救回（fresh2-11-en 与 fresh2-17-fr）与仅存的 ${VALS.freshV3Missed} 通外部语音 agent 漏挂（fresh2-05-zh 因模型只致谢未道别致 lg=${VALS.zh05LetsGo}，fresh2-29-ar 与 fresh2-35-ja 因 pClose 分别为 ${VALS.ar29PClose} 与 ${VALS.ja35PClose} 贴近冻结线 ${VALS.ratifyOrder1Close}）。`,
    )
  },
  solvability: () => {
    const entries = Object.entries(SHIP_V3.fresh.solvability)
    return tbl(
      `分布外新鲜集 m10fresh2（${freshV3.calls} 通）各「语言 × 采纳后难度」格子的被解决性与样本量核查（生成自 rounds/shipped-v3-readings.json）`,
      ['语言 / 难度格', '通数', '样本量状态', '残余错数', '错率', '是否零错解决', '低区分度占比'],
      entries.map(([k, v]) => [
        `<code>${esc(k)}</code>`,
        v.calls,
        esc(v.sampleStatus),
        v.errors,
        `${v.errorRatePct}%`,
        v.solved ? '<b>是</b>' : '否',
        `${v.lowDiscriminationPct}%`,
      ]),
      '错率为 0% 且样本量状态为 ok 的格子代表该语种在当前难度分布下已被完全解决；仅 zh/L1、ar/L1、ja/L1 各余 1 通外部语音 agent 漏挂，指明了下一程补充高难度对抗样本的精确靶点。',
    )
  },
  artifacts: () =>
    tbl(
      '可追溯原件、预先登记与数据校验哈希索引（全部读取自 data/manifest.json 与台账元数据）',
      ['资产类别', '路径或登记标识', '规模 / 行数', 'SHA-256 摘要或锚点标识'],
      [
        [
          '路线图与预先登记',
          '<code>#2222</code> 评论 <code>7581657157</code> / <code>7584417313</code> / <code>7588580094</code>',
          `R1-R3 / R4-R8 / m10fresh2 三段登记`,
          '<code>prereg/2026-12-10-m10fresh2-ood-confirmation.md</code>',
        ],
        [
          '分布外新鲜集蒸馏流',
          '<code>data/multilang/m10fresh2.jsonl.gz</code>',
          `${MANIFEST.files['multilang/m10fresh2.jsonl.gz'].lines} 行（${MANIFEST.files['multilang/m10fresh2.jsonl.gz'].bytes.toLocaleString('en-US')} B）`,
          `<code>${esc(MANIFEST.files['multilang/m10fresh2.jsonl.gz'].sha256)}</code>`,
        ],
        [
          '联合判定旁路全集',
          '<code>data/side/r08-exchange-judge.jsonl.gz</code>',
          `${MANIFEST.files['side/r08-exchange-judge.jsonl.gz'].lines.toLocaleString('en-US')} 行（${MANIFEST.files['side/r08-exchange-judge.jsonl.gz'].bytes.toLocaleString('en-US')} B）`,
          `<code>${esc(MANIFEST.files['side/r08-exchange-judge.jsonl.gz'].sha256)}</code>`,
        ],
        [
          '初始五模型难度定级',
          '<code>data/difficulty.json</code>',
          `${DIFF0.summary.totalCalls} 通（${MANIFEST.files['difficulty.json'].bytes.toLocaleString('en-US')} B）`,
          `<code>${esc(MANIFEST.files['difficulty.json'].sha256)}</code>`,
        ],
        [
          '采纳后五模型难度重测',
          '<code>data/difficulty-adopted-v3.json</code>',
          `${DIFF3.summary.totalCalls} 通（${MANIFEST.files['difficulty-adopted-v3.json'].bytes.toLocaleString('en-US')} B）`,
          `<code>${esc(MANIFEST.files['difficulty-adopted-v3.json'].sha256)}</code>`,
        ],
        [
          '十语种与新鲜集原始包',
          `<code>${esc(MANIFEST.m10fresh2RawArchive.name)}</code>`,
          `${MANIFEST.m10fresh2RawArchive.bytes.toLocaleString('en-US')} B（本机主检出归档）`,
          `<code>${esc(MANIFEST.m10fresh2RawArchive.sha256)}</code>`,
        ],
      ],
      '核验人员可用 sha256sum 逐字节比对上述数据文件，再运行 node bench/compare.mjs 与本论文目录下的 node build.mjs 复现全部表格、区间与图表坐标。',
    ),
}

const FIGURES = {
  pareto: () => {
    const tunePts = [
      {
        id: 'ANCHOR',
        label: 'ANCHOR',
        tok: tuneAnc.resources.decisionInputTokensPerCallPreHang,
        cost: tuneAnc.algorithm.costPerCall,
        totalCost: tuneAnc.algorithm.cost,
        role: 'base',
        dx: -8,
        dy: -10,
        anchor: 'end',
      },
      {
        id: 'v2',
        label: 'shipped-v2 (R1-R3)',
        tok: tuneV2.resources.decisionInputTokensPerCallPreHang,
        cost: tuneV2.algorithm.costPerCall,
        totalCost: tuneV2.algorithm.cost,
        role: 'track1',
        dx: 8,
        dy: 14,
        anchor: 'start',
      },
      {
        id: 'r04',
        label: 'r04 静态放宽(否证)',
        tok: R04.readings.candidate.all.resources.decisionInputTokensPerCallPreHang,
        cost: R04.readings.candidate.all.algorithm.costPerCall,
        totalCost: R04.readings.candidate.all.algorithm.cost,
        role: 'reject',
        dx: -8,
        dy: 4,
        anchor: 'end',
      },
      {
        id: 'r06',
        label: 'r06 阶段追踪',
        tok: R06.readings.candidate.all.resources.decisionInputTokensPerCallPreHang,
        cost: R06.readings.candidate.all.algorithm.costPerCall,
        totalCost: R06.readings.candidate.all.algorithm.cost,
        role: 'track2',
        dx: 8,
        dy: -6,
        anchor: 'start',
      },
      {
        id: 'r07',
        label: 'r07 静默并行判定',
        tok: R07.readings.candidate.all.resources.decisionInputTokensPerCallPreHang,
        cost: R07.readings.candidate.all.algorithm.costPerCall,
        totalCost: R07.readings.candidate.all.algorithm.cost,
        role: 'track2',
        dx: 8,
        dy: 14,
        anchor: 'start',
      },
      {
        id: 'v3',
        label: 'shipped-v3 定稿',
        tok: tuneV3.resources.decisionInputTokensPerCallPreHang,
        cost: tuneV3.algorithm.costPerCall,
        totalCost: tuneV3.algorithm.cost,
        role: 'adopted',
        dx: 10,
        dy: -13,
        anchor: 'start',
      },
    ]

    const freshPts = [
      {
        id: 'f-anchor',
        label: 'ANCHOR',
        tok: freshAnc.resources.decisionInputTokensPerCallPreHang,
        cost: freshAnc.algorithm.costPerCall,
        totalCost: freshAnc.algorithm.cost,
        role: 'base',
        dx: 0,
        dy: -12,
        anchor: 'middle',
      },
      {
        id: 'f-v2',
        label: 'shipped-v2',
        tok: freshV2.resources.decisionInputTokensPerCallPreHang,
        cost: freshV2.algorithm.costPerCall,
        totalCost: freshV2.algorithm.cost,
        role: 'track1',
        dx: -8,
        dy: 16,
        anchor: 'end',
      },
      {
        id: 'f-v3',
        label: 'shipped-v3 定稿',
        tok: freshV3.resources.decisionInputTokensPerCallPreHang,
        cost: freshV3.algorithm.costPerCall,
        totalCost: freshV3.algorithm.cost,
        role: 'adopted',
        dx: 10,
        dy: -10,
        anchor: 'start',
      },
    ]

    const mapPanel = (pts, box) => {
      const toks = pts.map(p => p.tok)
      const costs = pts.map(p => p.cost)
      const minT = Math.floor(Math.min(...toks) / 5000) * 5000 - 3000
      const maxT = Math.ceil(Math.max(...toks) / 5000) * 5000 + 4000
      const minC = Math.max(0, Math.floor(Math.min(...costs) * 20) / 20 - 0.03)
      const maxC = Math.ceil(Math.max(...costs) * 20) / 20 + 0.04
      const sx = t => box.x + ((t - minT) / (maxT - minT)) * box.w
      const sy = c => box.y + box.h - ((c - minC) / (maxC - minC)) * box.h
      return { pts: pts.map(p => ({ ...p, cx: sx(p.tok), cy: sy(p.cost) })), minT, maxT, minC, maxC, sx, sy }
    }

    const leftBox = { x: 58, y: 54, w: 340, h: 196 }
    const rightBox = { x: 472, y: 54, w: 286, h: 196 }
    const L = mapPanel(tunePts, leftBox)
    const R = mapPanel(freshPts, rightBox)

    const renderMark = p => {
      const tip = `${p.label}: 每通代价 ${p.cost.toFixed(3)} (总代价 ${p.totalCost}), 挂断前判定输入 ${p.tok.toLocaleString('en-US')} tok/通`
      if (p.role === 'reject') {
        return `<g class="viz-pt" data-tip="${esc(tip)}"><title>${esc(tip)}</title><circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="6" fill="var(--card)" stroke="var(--viz-orange)" stroke-width="2.4"/><path d="M${(p.cx - 3.2).toFixed(1)},${(p.cy - 3.2).toFixed(1)} L${(p.cx + 3.2).toFixed(1)},${(p.cy + 3.2).toFixed(1)} M${(p.cx - 3.2).toFixed(1)},${(p.cy + 3.2).toFixed(1)} L${(p.cx + 3.2).toFixed(1)},${(p.cy - 3.2).toFixed(1)}" stroke="var(--viz-orange)" stroke-width="1.8"/><text x="${(p.cx + p.dx).toFixed(1)}" y="${(p.cy + p.dy).toFixed(1)}" text-anchor="${p.anchor}" font-size="10.5" fill="var(--fg)">${esc(p.label)}</text></g>`
      }
      if (p.role === 'adopted') {
        return `<g class="viz-pt" data-tip="${esc(tip)}"><title>${esc(tip)}</title><circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="8" fill="none" stroke="var(--viz-blue)" stroke-width="1.8"/><circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="5" fill="var(--viz-blue)" stroke="var(--card)" stroke-width="1.8"/><text x="${(p.cx + p.dx).toFixed(1)}" y="${(p.cy + p.dy).toFixed(1)}" text-anchor="${p.anchor}" font-size="11" font-weight="700" fill="var(--fg)">${esc(p.label)} (${p.cost.toFixed(3)}, ${(p.tok / 1000).toFixed(1)}k)</text></g>`
      }
      if (p.role === 'track1') {
        return `<g class="viz-pt" data-tip="${esc(tip)}"><title>${esc(tip)}</title><rect x="${(p.cx - 4.5).toFixed(1)}" y="${(p.cy - 4.5).toFixed(1)}" width="9" height="9" rx="2" fill="var(--viz-aqua)" stroke="var(--card)" stroke-width="1.8"/><text x="${(p.cx + p.dx).toFixed(1)}" y="${(p.cy + p.dy).toFixed(1)}" text-anchor="${p.anchor}" font-size="10.5" fill="var(--fg)">${esc(p.label)}</text></g>`
      }
      const col = p.role === 'track2' ? 'var(--viz-blue)' : 'var(--viz-neutral)'
      return `<g class="viz-pt" data-tip="${esc(tip)}"><title>${esc(tip)}</title><circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="4.8" fill="${col}" stroke="var(--card)" stroke-width="1.8"/><text x="${(p.cx + p.dx).toFixed(1)}" y="${(p.cy + p.dy).toFixed(1)}" text-anchor="${p.anchor}" font-size="10.5" fill="var(--muted)">${esc(p.label)}</text></g>`
    }

    const renderGrid = (M, box, xTicks, yTicks, titleText) => {
      const gx = xTicks
        .map(
          t =>
            `<line x1="${M.sx(t).toFixed(1)}" y1="${box.y}" x2="${M.sx(t).toFixed(1)}" y2="${box.y + box.h}" stroke="var(--line)" stroke-dasharray="2,3"/><text x="${M.sx(t).toFixed(1)}" y="${box.y + box.h + 16}" text-anchor="middle" font-size="10" fill="var(--muted)">${Math.round(t / 1000)}k</text>`,
        )
        .join('')
      const gy = yTicks
        .map(
          c =>
            `<line x1="${box.x}" y1="${M.sy(c).toFixed(1)}" x2="${box.x + box.w}" y2="${M.sy(c).toFixed(1)}" stroke="var(--line)" stroke-dasharray="2,3"/><text x="${box.x - 6}" y="${(M.sy(c) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${c.toFixed(2)}</text>`,
        )
        .join('')
      return `${gx}${gy}<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="none" stroke="var(--line)"/><text x="${box.x}" y="${box.y - 10}" font-size="11.5" font-weight="700" fill="var(--fg)">${esc(titleText)}</text><text x="${box.x + box.w / 2}" y="${box.y + box.h + 32}" text-anchor="middle" font-size="10.5" fill="var(--muted)">挂断前判定输入 token / 通（越左越省）</text>`
    }

    const byIdL = Object.fromEntries(L.pts.map(p => [p.id, p]))
    const pathMainL = ['ANCHOR', 'v2', 'r06', 'r07', 'v3']
      .map((k, i) => `${i === 0 ? 'M' : 'L'}${byIdL[k].cx.toFixed(1)},${byIdL[k].cy.toFixed(1)}`)
      .join(' ')
    const pathRejectL = `M${byIdL.v2.cx.toFixed(1)},${byIdL.v2.cy.toFixed(1)} L${byIdL.r04.cx.toFixed(1)},${byIdL.r04.cy.toFixed(1)}`
    const pathR = R.pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.cx.toFixed(1)},${p.cy.toFixed(1)}`)
      .join(' ')

    const lXTicks = [52000, 58000, 64000, 70000].filter(t => t >= L.minT && t <= L.maxT)
    const lYTicks = [0.18, 0.26, 0.34, 0.42].filter(c => c >= L.minC && c <= L.maxC)
    const rXTicks = [108000, 120000, 132000].filter(t => t >= R.minT && t <= R.maxT)
    const rYTicks = [0.05, 0.07, 0.09].filter(c => c >= R.minC && c <= R.maxC)

    const svg = `<svg viewBox="0 0 780 300" width="100%" role="img" aria-label="质量与判定 token 帕累托演进轨迹">
      <g font-size="10.5" fill="var(--muted)">
        <circle cx="58" cy="18" r="5" fill="var(--viz-blue)"/><circle cx="58" cy="18" r="7.5" fill="none" stroke="var(--viz-blue)" stroke-width="1.5"/><text x="70" y="22" fill="var(--fg)">异步 decide 演进与定稿 (Track 2)</text>
        <rect x="276" y="13.5" width="9" height="9" rx="2" fill="var(--viz-aqua)"/><text x="290" y="22" fill="var(--fg)">静态双序基线 (Track 1)</text>
        <circle cx="436" cy="18" r="5.5" fill="var(--card)" stroke="var(--viz-orange)" stroke-width="2.2"/><text x="447" y="22" fill="var(--fg)">静态无状态放宽否证 (r04)</text>
      </g>
      <text x="16" y="156" transform="rotate(-90 16 156)" text-anchor="middle" font-size="10.5" fill="var(--muted)">每通总代价（越低越好）</text>
      ${renderGrid(L, leftBox, lXTicks, lYTicks, `A. 调优集 (${tuneV3.calls} 通) 八轮帕累托演进`)}
      <path d="${pathRejectL}" fill="none" stroke="var(--viz-orange)" stroke-width="1.8" stroke-dasharray="4,3"/>
      <path d="${pathMainL}" fill="none" stroke="var(--viz-blue)" stroke-width="2"/>
      ${L.pts.map(renderMark).join('')}
      ${renderGrid(R, rightBox, rXTicks, rYTicks, `B. 分布外新鲜集 m10fresh2 (${freshV3.calls} 通，只读 1/1)`)}
      <path d="${pathR}" fill="none" stroke="var(--viz-blue)" stroke-width="2"/>
      ${R.pts.map(renderMark).join('')}
    </svg>`
    return fig(
      svg,
      `调优集（左，${tuneV3.calls} 通）与只读一次非平行分布外新鲜集 m10fresh2（右，${freshV3.calls} 通）上的「每通算法代价对每通判定输入 token」帕累托轨迹`,
      '横轴越靠左代表每通消耗的判定 token 越少，纵轴越靠下代表误挂与漏挂综合代价越低，因此左下角为理想占优区；静态放宽 r04 向右上恶化，而定稿 shipped-v3 在两套切片上同时跳入左下角，质量与 token 同步胜过 ANCHOR 与 shipped-v2。',
    )
  },
  timeline: () => {
    const maxMs = 2150
    const x0 = 158
    const w = 588
    const sx = ms => x0 + (ms / maxMs) * w
    const replyOnsetMs = SHIP_V3.tuning.all.latency.replyLatencyMsP50
    const replyDoneExampleMs = replyOnsetMs + 320
    const decideDoneMs = replyDoneExampleMs + WARM_DECIDE_RTT_MS
    const serialDoneMs = markedSilenceMs + WARM_DECIDE_RTT_MS

    const ticks = [
      0,
      Math.round(replyOnsetMs / 2),
      replyOnsetMs,
      R08_SHORT_MARKED_MS,
      markedSilenceMs,
      unmarkedSilenceMs,
      anchorSilenceMs,
    ]
    const tickEls = ticks
      .map(
        ms =>
          `<line x1="${sx(ms).toFixed(1)}" y1="42" x2="${sx(ms).toFixed(1)}" y2="202" stroke="var(--line)" stroke-dasharray="2,3"/><text x="${sx(ms).toFixed(1)}" y="36" text-anchor="middle" font-size="9.8" fill="var(--muted)">${ms}ms</text>`,
      )
      .join('')

    const tipSilence = `句法自适应来电静默窗：带终结标点等 ${markedSilenceMs} ms，无标点等 ${unmarkedSilenceMs} ms（锚点固定 ${anchorSilenceMs} ms）`
    const tipParallel = `静默窗内并行推测 decide：热连接 RTT ${WARM_DECIDE_RTT_MS} ms 完全落在 ${markedSilenceMs} ms 静默到期前，调优集 ${splitLive.tuning.maskedPct}%、留出集 ${splitLive.holdout.maskedPct}%、新鲜集 ${splitLive.fresh.maskedPct}% 共同挂对通话实现 <=0 ms 零死寂增量`
    const tipSerial = `串行对照（去掉推测并行）：等 ${markedSilenceMs}/${unmarkedSilenceMs} ms 静默期满才发起 decide，三切片配对死寂增加 ${VALS.ablSerialTuneDeltaMs}..${VALS.ablSerialFreshDeltaMs} ms`

    const svg = `<svg viewBox="0 0 780 292" width="100%" role="img" aria-label="静默窗内并行推测 decide 时序掩蔽与流式裁剪机理">
      <g font-size="10.5">
        <rect x="158" y="8" width="12" height="10" rx="2" fill="var(--viz-aqua)"/><text x="175" y="17" fill="var(--fg)">来电句法静默等待窗 (${markedSilenceMs}/${unmarkedSilenceMs} ms)</text>
        <rect x="392" y="8" width="12" height="10" rx="2" fill="var(--viz-blue)"/><text x="409" y="17" fill="var(--fg)">并行推测 decide (${WARM_DECIDE_RTT_MS} ms 热 RTT 被掩蔽)</text>
        <rect x="628" y="8" width="12" height="10" rx="2" fill="var(--viz-orange)"/><text x="645" y="17" fill="var(--fg)">串行附加等待</text>
      </g>
      ${tickEls}
      <text x="12" y="70" font-size="11" font-weight="600" fill="var(--fg)">1. 来电静默计时</text>
      <g class="viz-pt" data-tip="${esc(tipSilence)}"><title>${esc(tipSilence)}</title>
        <rect x="${sx(0).toFixed(1)}" y="56" width="${(sx(markedSilenceMs) - sx(0)).toFixed(1)}" height="20" rx="4" fill="var(--viz-aqua)"/>
        <rect x="${sx(markedSilenceMs).toFixed(1)}" y="56" width="${(sx(unmarkedSilenceMs) - sx(markedSilenceMs)).toFixed(1)}" height="20" rx="3" fill="var(--viz-aqua)" fill-opacity="0.45"/>
        <text x="${sx(markedSilenceMs / 2).toFixed(1)}" y="70" text-anchor="middle" font-size="10.5" font-weight="600" fill="#ffffff">标点完整句 ${markedSilenceMs} ms（无标点 ${unmarkedSilenceMs} ms）</text>
      </g>

      <text x="12" y="118" font-size="11" font-weight="600" fill="var(--fg)">2. 定稿并行推测</text>
      <g class="viz-pt" data-tip="${esc(tipParallel)}"><title>${esc(tipParallel)}</title>
        <rect x="${sx(replyOnsetMs).toFixed(1)}" y="104" width="${(sx(replyDoneExampleMs) - sx(replyOnsetMs)).toFixed(1)}" height="20" rx="4" fill="var(--viz-neutral)" fill-opacity="0.35"/>
        <text x="${((sx(replyOnsetMs) + sx(replyDoneExampleMs)) / 2).toFixed(1)}" y="118" text-anchor="middle" font-size="10" fill="var(--fg)">助手道别播报</text>
        <rect x="${sx(replyDoneExampleMs).toFixed(1)}" y="104" width="${(sx(decideDoneMs) - sx(replyDoneExampleMs)).toFixed(1)}" height="20" rx="4" fill="var(--viz-blue)"/>
        <text x="${(sx(decideDoneMs) + 6).toFixed(1)}" y="118" font-size="10.5" font-weight="600" fill="var(--fg)">${markedSilenceMs} ms 准点挂断（0 ms 增量）</text>
        <text x="${sx(replyOnsetMs).toFixed(1)}" y="138" font-size="10" fill="var(--muted)">静默窗掩蔽覆盖率：调优 ${splitLive.tuning.maskedPct}% · 留出 ${splitLive.holdout.maskedPct}% · 新鲜 ${splitLive.fresh.maskedPct}%</text>
      </g>

      <text x="12" y="182" font-size="11" font-weight="600" fill="var(--fg)">3. 串行消融对照</text>
      <g class="viz-pt" data-tip="${esc(tipSerial)}"><title>${esc(tipSerial)}</title>
        <rect x="${sx(0).toFixed(1)}" y="168" width="${(sx(markedSilenceMs) - sx(0)).toFixed(1)}" height="20" rx="4" fill="var(--viz-neutral)" fill-opacity="0.25"/>
        <text x="${sx(markedSilenceMs / 2).toFixed(1)}" y="182" text-anchor="middle" font-size="10" fill="var(--muted)">静默期满后才串行发起 decide</text>
        <rect x="${sx(markedSilenceMs).toFixed(1)}" y="168" width="${(sx(serialDoneMs) - sx(markedSilenceMs)).toFixed(1)}" height="20" rx="4" fill="var(--viz-orange)"/>
        <text x="${(sx(serialDoneMs) + 6).toFixed(1)}" y="182" font-size="10.5" font-weight="600" fill="var(--fg)">${VALS.ablSerialTuneDeltaMs}..${VALS.ablSerialFreshDeltaMs} ms</text>
      </g>

      <rect x="12" y="226" width="752" height="52" rx="6" fill="var(--bg)" stroke="var(--line)"/>
      <text x="24" y="247" font-size="11" font-weight="700" fill="var(--fg)">流式裁剪省 token 账本（每次来电增量恒省 -${SHIPPED_MINUS_R08_CALLER_TOKENS} tok，保留 ${VALS.callerKeptQuestions} 题概率漂移 MAE = ${VALS.zeroDriftMae}）：</text>
      <text x="24" y="266" font-size="10.5" fill="var(--muted)">移交 quote + keep 后每通挂断前净省：调优集 -${VALS.tuneTokSavedVsV2Abs} tok (-${VALS.tuneTokDropVsV2Pct}%) · 留出集 -${VALS.holdTokSavedVsV2Abs} tok · 分布外多轮新鲜集 m10fresh2 -${VALS.freshTokSavedVsV2Abs} tok (-${VALS.freshTokDropVsV2Pct}%)</text>
    </svg>`
    return fig(
      svg,
      'Heartbeat Thinking 来电静默窗内并行推测 decide 时序掩蔽原理与正交三守门流式裁剪账本',
      `时间轴以人最后一句尾音结束时刻为 0 ms；由于助手道别通常在 ${markedSilenceMs}/${unmarkedSilenceMs} ms 静默到期前至少 ${WARM_DECIDE_RTT_MS} ms 落定，后台并行发起的 decide 完全藏在来电静默等待期内，在 ${splitLive.tuning.maskedPct}% 至 ${splitLive.holdout.maskedPct}%（新鲜集 ${splitLive.fresh.maskedPct}%）的共同挂对通话上做到零死寂增量，同时删去 quote 与 keep 在每次流式增量上持续节流。`,
    )
  },
  difficulty: () => {
    const maxCount = Math.max(DIFF3.summary.L1, DIFF0.summary.L1) + 40
    const x0 = 156
    const barMaxW = 470
    const sw = n => Math.round((n / maxCount) * barMaxW)
    const lvls = [
      ['L1 易 (<1/3 错)', DIFF0.summary.L1, DIFF3.summary.L1, 'var(--viz-aqua)'],
      ['L2 中 (1/3..2/3)', DIFF0.summary.L2, DIFF3.summary.L2, 'var(--viz-blue)'],
      ['L3 难 (>=2/3 错)', DIFF0.summary.L3, DIFF3.summary.L3, 'var(--viz-orange)'],
      ['五模型 5/5 全错', DIFF0.summary.allWrongCount, DIFF3.summary.allWrongCount, 'var(--viz-orange)'],
    ]
    const rows = lvls
      .map(([name, b0, b3, col], i) => {
        const y = 44 + i * 54
        const w0 = sw(b0)
        const w3 = sw(b3)
        const tip = `${name}: 锚点 ${b0} 通 -> 定稿 shipped-v3 重测 ${b3} 通 (${b3 - b0 >= 0 ? '+' : ''}${b3 - b0} 通)`
        return `<g class="viz-pt" data-tip="${esc(tip)}"><title>${esc(tip)}</title><text x="12" y="${y + 15}" font-size="11.5" font-weight="600" fill="var(--fg)">${esc(name)}</text>
        <rect x="${x0}" y="${y}" width="${w0}" height="13" rx="3" fill="var(--viz-neutral)" fill-opacity="0.55"/>
        <text x="${x0 + w0 + 6}" y="${y + 10.5}" font-size="10.5" fill="var(--muted)">锚点 ${b0} 通</text>
        <rect x="${x0}" y="${y + 16}" width="${w3}" height="13" rx="3" fill="${col}"/>
        <text x="${x0 + w3 + 6}" y="${y + 26.5}" font-size="10.5" font-weight="700" fill="var(--fg)">定稿 ${b3} 通 (${b3 - b0 >= 0 ? '+' : ''}${b3 - b0})</text></g>`
      })
      .join('\n')
    const svg = `<svg viewBox="0 0 760 268" width="100%" role="img" aria-label="五模型测验组 715 通主集难度迁移">
      <text x="${x0}" y="22" font-size="12" font-weight="700" fill="var(--fg)">全部 ${primaryCalls} 通主测评集在五模型测验组下的难度迁移（L3 高难通话下降 ${VALS.diffL3DropPct}%，原规模为现规模 ${VALS.diffL3Ratio} 倍）</text>
      ${rows}
    </svg>`
    return fig(
      svg,
      `五模型测验组（panel-v1-2026-12-10）在全部 ${primaryCalls} 通主集上对锚点规则与定稿 shipped-r08-ablated 重测的难度分布对比`,
      '每一组上条灰色为锚点规则下的通话数，下条彩色为采纳定稿后的重测通话数；L1 易题越多、L3 难题与五模型全错题越少，代表策略把原先多模型普遍判错的跨轮收尾与假预收尾转化为了确定可解的常规题。',
    )
  },
}

const htmlParts = []
let title = ''
for (const block of body.trim().split(/\n\n+/u)) {
  if (block.startsWith('# ')) {
    title = block.slice(2).trim()
    htmlParts.push(`<h1>${esc(title)}</h1>`)
  } else if (block.startsWith('!sub ')) {
    htmlParts.push(`<p class="sub">${esc(block.slice(5))}</p>`)
  } else if (block.startsWith('!meta ')) {
    htmlParts.push(`<p class="meta">${esc(block.slice(6))}</p>`)
  } else if (block.startsWith('!exec ')) {
    htmlParts.push(`<div class="exec"><b>三句话结论。</b>${md(block.slice(6))}</div>`)
  } else if (block.startsWith('!abstract ')) {
    htmlParts.push(`<div class="abs"><b>摘要。</b>${md(block.slice(10))}</div>`)
  } else if (block.startsWith('### ')) {
    htmlParts.push(`<h3>${esc(block.slice(4))}</h3>`)
  } else if (block.startsWith('## ')) {
    htmlParts.push(`<h2>${esc(block.slice(3))}</h2>`)
  } else if (block.startsWith('!table ')) {
    const n = block.slice(7).trim()
    assert(Boolean(TABLES[n]), `no generator for !table ${n}`)
    htmlParts.push(TABLES[n]())
  } else if (block.startsWith('!figure ')) {
    const n = block.slice(8).trim()
    assert(Boolean(FIGURES[n]), `no generator for !figure ${n}`)
    htmlParts.push(FIGURES[n]())
  } else if (block === '!refs') {
    htmlParts.push(
      `<ol class="refs">${cited.map((k, i) => `<li id="ref-${i + 1}">${REFS[k]}</li>`).join('')}</ol>`,
    )
  } else if (block.startsWith('- ')) {
    const lis = block
      .split('\n')
      .map(l => `<li>${md(l.replace(/^\s*-\s+/u, ''))}</li>`)
      .join('')
    htmlParts.push(`<ul>${lis}</ul>`)
  } else if (/^\d+\.\s/u.test(block)) {
    const lis = block
      .split('\n')
      .filter(l => /^\d+\.\s/u.test(l))
      .map(l => `<li>${md(l.replace(/^\d+\.\s+/u, ''))}</li>`)
      .join('')
    htmlParts.push(`<ol>${lis}</ol>`)
  } else {
    htmlParts.push(`<p>${md(block)}</p>`)
  }
}

const doc = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
:root{color-scheme:light;--bg:#fafaf9;--fg:#1c1917;--muted:#57534e;--card:#fcfcfb;--line:#e7e5e4;--accent:#184f95;--exec-bg:#f0f7ff;--viz-blue:#2a78d6;--viz-orange:#eb6834;--viz-aqua:#1baf7a;--viz-neutral:#78716c}
@media(prefers-color-scheme:dark){:root:where(:not([data-theme="light"])){color-scheme:dark;--bg:#121211;--fg:#f0efec;--muted:#c3c2b7;--card:#1a1a19;--line:#2c2a28;--accent:#6da7ec;--exec-bg:#172130;--viz-blue:#3987e5;--viz-orange:#d95926;--viz-aqua:#199e70;--viz-neutral:#a8a29e}}
:root[data-theme="dark"]{color-scheme:dark;--bg:#121211;--fg:#f0efec;--muted:#c3c2b7;--card:#1a1a19;--line:#2c2a28;--accent:#6da7ec;--exec-bg:#172130;--viz-blue:#3987e5;--viz-orange:#d95926;--viz-aqua:#199e70;--viz-neutral:#a8a29e}
body{max-width:980px;margin:0 auto;padding:40px 20px 88px;background:var(--bg);color:var(--fg);font:16px/1.72 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
h1{font-size:1.72rem;line-height:1.32;margin-bottom:.35rem}
h2{font-size:1.25rem;margin-top:2.25rem;border-bottom:1px solid var(--line);padding-bottom:.32rem}
h3{font-size:1.06rem;margin-top:1.4rem;margin-bottom:.4rem}
.sub,.meta{color:var(--muted);margin:.2rem 0}
.exec{background:var(--exec-bg);border:1.5px solid var(--viz-blue);border-radius:8px;padding:15px 18px;margin:18px 0}
.abs{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:16px 20px;margin:18px 0}
figure{margin:22px 0;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:14px 16px}
figcaption{font-size:.9rem;color:var(--fg);margin-bottom:8px}
.howread{font-size:.84rem;color:var(--muted);margin:10px 0 2px;line-height:1.55}
.tw{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:.84rem}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:600;background:var(--bg)}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.84em}
a{color:var(--accent)}
.viz-pt{cursor:pointer}
#vtip{position:fixed;pointer-events:none;display:none;max-width:340px;background:var(--fg);color:var(--bg);padding:6px 10px;border-radius:6px;font-size:12px;line-height:1.45;z-index:50;box-shadow:0 4px 14px rgba(0,0,0,.22)}
</style></head><body>${htmlParts.join('\n')}<div id="vtip" role="status" aria-live="polite"></div>
<script>
const tip=document.getElementById('vtip');
for(const el of document.querySelectorAll('.viz-pt')){
  el.addEventListener('mouseenter',()=>{const t=el.getAttribute('data-tip');if(t){tip.textContent=t;tip.style.display='block';}});
  el.addEventListener('mousemove',e=>{tip.style.left=Math.min(window.innerWidth-356,e.clientX+14)+'px';tip.style.top=Math.max(8,e.clientY-36)+'px';});
  el.addEventListener('mouseleave',()=>{tip.style.display='none';});
}
</script></body></html>\n`

assert(!EM_DASH_RE.test(doc), 'rendered HTML must not contain em-dash characters')
writeFileSync(outPath, doc)
console.log(
  `Built ${outPath} (${doc.length} bytes, ${tNo} tables, ${fNo} figures, ${cited.length} refs; all assertions passed)`,
)
