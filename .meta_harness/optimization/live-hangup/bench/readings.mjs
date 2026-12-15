import { writeFileSync } from 'node:fs'
import { loadRound, dataFile, MANIFEST } from './sim.mjs'
import { calls, decisionsOf } from './data.mjs'
import { score } from './joint.mjs'
import { prepare, outcomes, AND, clock } from './exchange.mjs'

const SCORER = 'v2'
const PRICE_PER_TOKEN = 0.1 / 1_000_000
const PRICE_TABLE = 'openai/gpt-6-luna@2026-12-10 ($0.10/1M input tokens)'

const asRows = names =>
  names
    .filter(n => MANIFEST.sets[n] !== undefined)
    .flatMap(loadRound)
    .map(call => ({ set: call.round, call, override: null, extra: decisionsOf(call) }))
export const LEGACY475 = [...calls, ...asRows(['mtona', 'mtonb', 'mtdone'])]
export const M10TUNE = asRows(['m10tune'])
export const M10FRESH_R1 = asRows(['m10fresh'])
export const M10TUNE_R03 = asRows(['m10tune_r03']).map(r => ({
  ...r,
  set: 'm10tune',
  call: { ...r.call, id: r.call.id.replace(/^m10tune_r03:/u, 'm10tune:') },
}))
export const M10TUNE_R05 = asRows(['m10tune_r05']).map(r => ({
  ...r,
  set: 'm10tune',
  call: { ...r.call, id: r.call.id.replace(/^m10tune_r05:/u, 'm10tune:') },
}))
export const TUNING535 = [...LEGACY475, ...M10TUNE]
export const TUNING595 = [...LEGACY475, ...M10TUNE, ...M10FRESH_R1]
export const M10FRESH2 = MANIFEST.sets.m10fresh2 ? asRows(['m10fresh2']) : []
export const J10TUNE = MANIFEST.sets.j10tune ? asRows(['j10tune']) : []
export const J10HOLD = MANIFEST.sets.j10hold ? asRows(['j10hold']) : []
export const J10FRESH = MANIFEST.sets.j10fresh ? asRows(['j10fresh']) : []
export const TUNING = [...TUNING595, ...M10FRESH2, ...J10TUNE]
export const HOLDOUT5 = asRows(['m10hold'])
export const HOLDOUT = J10HOLD.length > 0 ? J10HOLD : HOLDOUT5
export const FRESH = J10FRESH.length > 0 ? J10FRESH : M10FRESH2
export const SPLITS = {
  tuning: TUNING,
  tuning595: TUNING595,
  tuning535: TUNING535,
  holdout: HOLDOUT,
  holdout5: HOLDOUT5,
  fresh: FRESH,
  m10fresh2: M10FRESH2,
  m10fresh_r1: M10FRESH_R1,
  legacy475: LEGACY475,
  m10tune: M10TUNE,
  m10tune_r03: M10TUNE_R03,
  m10tune_r05: M10TUNE_R05,
  j10tune: J10TUNE,
  j10hold: J10HOLD,
  j10fresh: J10FRESH,
}
export const ALL = TUNING

const byId = new Map([...TUNING, ...HOLDOUT5, ...J10HOLD, ...J10FRESH].map(c => [c.call.id, c]))
const ROW_OF = new WeakMap()
const rowOf = o => ROW_OF.get(o) ?? byId.get(o.call)
const DIFF_CACHE = new Map()
const diffDocOf = (file = 'difficulty.json') => {
  if (!DIFF_CACHE.has(file)) DIFF_CACHE.set(file, JSON.parse(dataFile(file).toString('utf8')))
  return DIFF_CACHE.get(file)
}

export const ANCHOR = {
  name: "anchor: closes ≥ 0.2 and lets_go ≥ 0.9, after 2 s of silence from the caller's last word",
  seg: clock(2000),
  policy: AND(0.2, 0.9),
}

export const registerRows = rows => {
  for (const r of rows) byId.set(r.call.id, r)
  return rows
}

export const outcomesOf = (rule, target = 'tuning') => {
  const list = Array.isArray(target) ? registerRows(target) : SPLITS[target]
  if (!list) throw new Error(`unknown split ${String(target)}`)
  const rowsById = new Map(list.map(r => [r.call.id, r]))
  return outcomes(prepare(rule.seg, list), rule.policy).map(o => {
    const row = rowsById.get(o.call)
    if (row !== undefined) ROW_OF.set(o, row)
    return o
  })
}

export const langOf = o => rowOf(o).call.run.call.lang
export const kindOf = o =>
  rowOf(o).call.run.call.kind ?? (rowOf(o).call.run.call.after === undefined ? 'single' : 'multi')
export const userClassOf = o => rowOf(o).call.run.call.userClass ?? 'human'
export const difficultyOf = (o, file = 'difficulty.json') =>
  diffDocOf(typeof file === 'string' ? file : 'difficulty.json').calls[o.call]?.level ?? 'ungraded'
export const lowDiscOf = (o, file = 'difficulty.json') =>
  Boolean(
    diffDocOf(typeof file === 'string' ? file : 'difficulty.json').calls[o.call]?.lowDiscrimination,
  )
export const familyOf = o => {
  const row = rowOf(o)
  if (row.call.run.call.family) return row.call.run.call.family
  if (kindOf(o) === 'multi')
    return `mt:${o.call.split(':')[1].replace(/^mt-/u, '').replace(/-\d+$/u, '')}`
  return o.call
}

const OLD = new Set(['recorded', 'mtdev', 'mtheld', 'mtfresh'])
export const instructionsOf = o => (OLD.has(o.set) ? 'old' : 'new')

export function callResourceOf(o, rule = ANCHOR) {
  const row = rowOf(o)
  const run = row.call.run
  const cutoff = o.hangT ?? Infinity
  if (typeof rule?.policy?.callTokens === 'function') return rule.policy.callTokens(row, o)
  const weights = rule?.policy?.tokenWeights ?? { callerScale: 1, modelScale: 1 }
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
    preHangTokens += baseTok * (isCaller ? weights.callerScale : weights.modelScale)
  }
  return { recordedCalls, preHangCalls, preHangTokens: Math.round(preHangTokens) }
}

const q = (xs, p) =>
  xs.length === 0
    ? null
    : [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))]
const pct = x => (x === null ? null : Math.round(1000 * x) / 10)
const round = (x, d = 1) => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d)

function replyLatenciesOf(rows) {
  const lats = []
  for (const r of rows) {
    const { says, run } = r.call
    for (let k = 0; k < says.length; k += 1) {
      const say = says[k]
      const next = says[k + 1]
      const firstMod = run.events.find(
        ({ t, e }) =>
          e.type === 'session.output_transcript.delta' &&
          t >= say.to &&
          (next === undefined || t < next.from),
      )
      if (firstMod) lats.push(firstMod.t - say.to)
    }
  }
  return lats
}

export function family(outs, rule = ANCHOR) {
  const s = score(outs)
  const rows = outs.map(rowOf)
  const seconds = rows.map(r => r.call.run.closed?.seconds ?? 0)
  const res = outs.map(o => callResourceOf(o, rule))
  const repLats = replyLatenciesOf(rows)
  const ext = outs.filter(o => userClassOf(o) === 'external_agent')
  const extErr = ext.filter(o => o.kind === 'early' || o.kind === 'missed').length
  const cuts = outs.filter(o => o.kind === 'right' && o.modelReplyCut).length
  const meanPreTok =
    outs.length === 0 ? 0 : res.reduce((a, b) => a + b.preHangTokens, 0) / outs.length
  const per100 = k => (outs.length === 0 ? null : round((100 * s[k]) / outs.length, 1))
  return {
    calls: outs.length,
    algorithm: {
      right: s.right,
      early: s.early,
      missed: s.missed,
      ambiguous: s.ambiguous,
      quiet: s.quiet,
      precision: pct(s.precision),
      recall: pct(s.recall),
      cost: s.cost,
      costPerCall: outs.length === 0 ? null : round(s.cost / outs.length, 3),
    },
    product: {
      interruptedPer100Calls: per100('early'),
      manualHangUpsPer100Calls: per100('missed'),
      externalAgentErrorPer100Calls:
        ext.length === 0 ? null : round((100 * extErr) / ext.length, 1),
      modelReplyCutPer100Hangups: s.right === 0 ? null : round((100 * cuts) / s.right, 1),
      callerSecondsPerCall: Object.fromEntries(
        [5, 10, 15, 30].map(m => [
          m,
          outs.length === 0 ? null : round(score(outs, m).seconds / outs.length, 1),
        ]),
      ),
    },
    latency: {
      deadAirMsP50: s.p50,
      deadAirMsP90: s.p90,
      deadAirMsMean: s.mean,
      replyLatencyMsP50: q(repLats, 0.5),
      replyLatencyMsP90: q(repLats, 0.9),
    },
    resources: {
      decisionCallsPerCallPreHang:
        outs.length === 0
          ? null
          : round(res.reduce((a, b) => a + b.preHangCalls, 0) / outs.length, 1),
      decisionCallsPerCallRecorded:
        outs.length === 0
          ? null
          : round(res.reduce((a, b) => a + b.recordedCalls, 0) / outs.length, 1),
      decisionInputTokensPerCallPreHang: outs.length === 0 ? null : Math.round(meanPreTok),
      decisionUsdPer100CallsPreHang:
        outs.length === 0 ? null : round(100 * meanPreTok * PRICE_PER_TOKEN, 4),
      priceTable: PRICE_TABLE,
      callSecondsRecordedP50: q(seconds, 0.5),
      callSecondsRecordedTotal: seconds.reduce((a, b) => a + b, 0),
    },
  }
}

export const split = (outs, key, rule = ANCHOR) =>
  Object.fromEntries(
    [...new Set(outs.map(key))].sort().map(v => [
      v,
      family(
        outs.filter(o => key(o) === v),
        rule,
      ),
    ]),
  )

export function solvabilityOf(outs, diffFile = 'difficulty.json') {
  const keys = [...new Set(outs.map(o => `${langOf(o)}/${difficultyOf(o, diffFile)}`))].sort()
  return Object.fromEntries(
    keys.map(k => {
      const sub = outs.filter(o => `${langOf(o)}/${difficultyOf(o, diffFile)}` === k)
      const errors = sub.filter(o => o.kind === 'early' || o.kind === 'missed').length
      const lowDisc = sub.filter(o => lowDiscOf(o, diffFile)).length
      return [
        k,
        {
          calls: sub.length,
          sufficientSample: sub.length >= 5,
          sampleStatus: sub.length >= 5 ? 'ok' : '不够',
          errors,
          errorRatePct: round((100 * errors) / sub.length, 1),
          solved: errors === 0,
          lowDiscriminationPct: round((100 * lowDisc) / sub.length, 1),
        },
      ]
    }),
  )
}

export function readingsOf(rule, splitName = 'tuning', diffFile = 'difficulty.json') {
  const outs = outcomesOf(rule, splitName)
  return {
    scorer: SCORER,
    split: splitName,
    difficultySource: diffFile,
    work: { calls: outs.length, errors: 0 },
    rule: rule.name,
    all: family(outs, rule),
    ...(splitName === 'tuning' ? { legacy475: family(outcomesOf(rule, 'legacy475'), rule) } : {}),
    byLanguage: split(outs, langOf, rule),
    byDifficulty: split(outs, o => difficultyOf(o, diffFile), rule),
    byLanguageAndDifficulty: split(outs, o => `${langOf(o)}/${difficultyOf(o, diffFile)}`, rule),
    byLanguageAndKind: split(outs, o => `${langOf(o)}/${kindOf(o)}`, rule),
    byUserClass: split(outs, userClassOf, rule),
    byKind: split(outs, kindOf, rule),
    byInstructions: split(outs, instructionsOf, rule),
    solvability: solvabilityOf(outs, diffFile),
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const flags = process.argv.slice(2)
  const flag = name => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined)
  const splitName = flag('--split') ?? 'tuning'
  const result = readingsOf(ANCHOR, splitName)
  const jsonOut = flag('--json')
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(result, null, 1) + '\n')
  console.log(
    `work: calls=${result.work.calls} errors=${result.work.errors} split=${result.split} scorer=${result.scorer}`,
  )
  const show = (name, f) =>
    console.log(
      `${name.padEnd(14)} n=${String(f.calls).padStart(3)} | r=${f.algorithm.right} e=${f.algorithm.early} m=${f.algorithm.missed} cost=${f.algorithm.cost} P=${f.algorithm.precision}% R=${f.algorithm.recall}% | cut=${f.product.modelReplyCutPer100Hangups}% extErr=${f.product.externalAgentErrorPer100Calls ?? '-'}% | deadAir p50=${f.latency.deadAirMsP50} p90=${f.latency.deadAirMsP90} | tok/call=${f.resources.decisionInputTokensPerCallPreHang} $/100=${f.resources.decisionUsdPer100CallsPreHang}`,
    )
  show('all', result.all)
  if (result.legacy475) show('legacy475', result.legacy475)
  for (const rows of [result.byDifficulty, result.byUserClass, result.byLanguage])
    for (const [k, f] of Object.entries(rows)) show(k, f)
}
