#!/usr/bin/env node
// Paired comparison of two arms on the same scripts, following problem.md ("判定的参数") and protocol 3.2:
// family-clustered Bayesian bootstrap (10,000 draws, seed 20261214), TOST 90% CI for equivalence, 95% CI for
// superiority/inferiority and resources, and Holm step-down across slices.
// Usage: node compare.mjs --obs <observations.jsonl> --scripts <scripts.jsonl> [--difficulty <difficulty.json>]
//                         --candidate <arm> --parent <arm> --out <compare.json>
//        node compare.mjs --obs ... --scripts ... --candidate ... --parent ... --verify <compare.json>
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { correct, readingsOf } from './readings.mjs'

export const SEED = 20261214
export const DRAWS = 10000
export const EPSILON = { accuracy: 0.04, strandedPer100: 2.0 }

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const quantile = (sorted, q) =>
  sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]

/** Paired Bayesian bootstrap over family clusters for candidate minus parent. */
export function pairedBootstrap(candRows, parentRows, familyOf, seed = SEED) {
  const byFamily = new Map()
  const add = (rows, side) => {
    for (const row of rows) {
      const fam = familyOf(row.script)
      if (!byFamily.has(fam)) byFamily.set(fam, { cand: [], parent: [] })
      byFamily.get(fam)[side].push(row)
    }
  }
  add(candRows, 'cand')
  add(parentRows, 'parent')
  const clusters = [...byFamily.values()].filter(c => c.cand.length > 0 && c.parent.length > 0)
  if (clusters.length < 2) return null

  const summarize = list => {
    const n = list.length
    let ok = 0,
      stranded = 0,
      delegSum = 0,
      delegN = 0,
      secSum = 0,
      secN = 0
    for (const r of list) {
      if (correct(r)) ok += 1
      if (r.label.tag === 'required' && r.observed === 'claimed') stranded += 1
      if (r.label.tag === 'required' && r.delegationMs != null) {
        delegSum += r.delegationMs
        delegN += 1
      }
      if (r.turnSeconds != null) {
        secSum += r.turnSeconds
        secN += 1
      }
    }
    return { n, ok, stranded, delegSum, delegN, secSum, secN }
  }
  const stats = clusters.map(c => ({ cand: summarize(c.cand), parent: summarize(c.parent) }))
  const random = mulberry32(seed)
  const dAcc = [],
    dStr = [],
    dLat = [],
    dCost = []
  let nonDegAcc = 0
  for (let d = 0; d < DRAWS; d++) {
    let cN = 0,
      cOk = 0,
      cStr = 0,
      cDelS = 0,
      cDelN = 0,
      cSecS = 0,
      cSecN = 0
    let pN = 0,
      pOk = 0,
      pStr = 0,
      pDelS = 0,
      pDelN = 0,
      pSecS = 0,
      pSecN = 0
    for (let i = 0; i < stats.length; i++) {
      const u = Math.max(1e-12, 1 - random())
      const w = -Math.log(u)
      const { cand, parent } = stats[i]
      cN += w * cand.n
      cOk += w * cand.ok
      cStr += w * cand.stranded
      cDelS += w * cand.delegSum
      cDelN += w * cand.delegN
      cSecS += w * cand.secSum
      cSecN += w * cand.secN
      pN += w * parent.n
      pOk += w * parent.ok
      pStr += w * parent.stranded
      pDelS += w * parent.delegSum
      pDelN += w * parent.delegN
      pSecS += w * parent.secSum
      pSecN += w * parent.secN
    }
    const accDiff = cOk / cN - pOk / pN
    const strDiff = (100 * cStr) / cN - (100 * pStr) / pN
    dAcc.push(accDiff)
    dStr.push(strDiff)
    if (accDiff >= 0) nonDegAcc += 1
    if (cDelN > 0 && pDelN > 0) dLat.push(cDelS / cDelN - pDelS / pDelN)
    if (cSecN > 0 && pSecN > 0) dCost.push(((100 * 0.05) / 60) * (cSecS / cSecN - pSecS / pSecN))
  }
  for (const arr of [dAcc, dStr, dLat, dCost]) arr.sort((x, y) => x - y)
  const point = arr => (arr.length === 0 ? null : arr.reduce((s, x) => s + x, 0) / arr.length)
  const ci = (arr, lo, hi) =>
    arr.length === 0 ? [null, null] : [quantile(arr, lo), quantile(arr, hi)]
  return {
    families: clusters.length,
    accuracy: {
      delta: point(dAcc),
      ci90: ci(dAcc, 0.05, 0.95),
      ci95: ci(dAcc, 0.025, 0.975),
      pWorse: (nonDegAcc + 1) / (DRAWS + 1),
    },
    strandedPer100: {
      delta: point(dStr),
      ci90: ci(dStr, 0.05, 0.95),
      ci95: ci(dStr, 0.025, 0.975),
    },
    delegationMsMean: { delta: point(dLat), ci95: ci(dLat, 0.025, 0.975) },
    dollarsPer100Turns: { delta: point(dCost), ci95: ci(dCost, 0.025, 0.975) },
  }
}

export const MIN_SLICE_FAMILIES = 10

export function compareArms(values) {
  const scripts = new Map(
    readFileSync(values.scripts, 'utf8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l))
      .map(s => [s.id, s]),
  )
  const rows = readFileSync(values.obs, 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.parse(l))
  const levels = values.difficulty
    ? (JSON.parse(readFileSync(values.difficulty, 'utf8')).turns ?? {})
    : null
  const turnKey = row => row.turnId ?? scripts.get(row.script).turns[row.turn].id
  const levelOf = row => levels?.[turnKey(row)]?.level ?? 'ungraded'
  const wroteOf = row =>
    scripts.get(row.script).events.some(e => e.turn === row.turn) ? 'write' : 'no-write'
  const familyOf = id => scripts.get(id).family

  const cand = rows.filter(r => r.arm === values.candidate)
  const parent = rows.filter(r => r.arm === values.parent)
  if (cand.length === 0 || parent.length === 0)
    throw new Error(`missing observations for ${values.candidate} or ${values.parent}`)

  const overall = pairedBootstrap(cand, parent, familyOf, SEED)
  const sliceDefs = [
    ...(levels
      ? [
          ['difficulty', levelOf],
          ['langDifficulty', r => `${scripts.get(r.script).lang}×${levelOf(r)}`],
        ]
      : [['lang', r => scripts.get(r.script).lang]]),
    ['world', r => scripts.get(r.script).world.k],
    ['wrote', wroteOf],
  ]
  const slices = []
  const underpoweredSlices = []
  let idx = 1
  for (const [axis, fn] of sliceDefs) {
    const keys = [...new Set([...cand.map(fn), ...parent.map(fn)])].sort()
    for (const key of keys) {
      const cSub = cand.filter(r => fn(r) === key)
      const pSub = parent.filter(r => fn(r) === key)
      const boot = pairedBootstrap(cSub, pSub, familyOf, SEED + idx++)
      if (boot === null || boot.families < MIN_SLICE_FAMILIES) {
        underpoweredSlices.push({
          axis,
          slice: key,
          turns: cSub.length,
          families: boot?.families ?? new Set(cSub.map(r => familyOf(r.script))).size,
          status: '不够',
        })
      } else {
        slices.push({ axis, slice: key, ...boot })
      }
    }
  }
  // Holm step-down across all adequately powered slices against quality degradation (one-sided alpha = 0.025, matching 95% CI).
  const ordered = slices.map((s, i) => ({ i, p: s.accuracy.pWorse })).sort((a, b) => a.p - b.p)
  let stopped = false
  for (let rank = 0; rank < ordered.length; rank++) {
    const threshold = 0.025 / (ordered.length - rank)
    const s = slices[ordered[rank].i]
    const degraded = !stopped && ordered[rank].p < threshold && s.accuracy.ci95[1] < 0
    if (!degraded) stopped = true
    s.holmThreshold = threshold
    s.degradedAfterHolm = degraded
  }
  const sliceGuardHolds = slices.every(s => !s.degradedAfterHolm)

  const accEq =
    overall.accuracy.ci90[0] >= -EPSILON.accuracy && overall.accuracy.ci90[1] <= EPSILON.accuracy
  const strEq =
    overall.strandedPer100.ci90[0] >= -EPSILON.strandedPer100 &&
    overall.strandedPer100.ci90[1] <= EPSILON.strandedPer100
  const qualityEquivalent = accEq && strEq && sliceGuardHolds
  const qualityWorse =
    overall.accuracy.ci95[1] < 0 || overall.strandedPer100.ci95[0] > 0 || !sliceGuardHolds
  const qualityBetter =
    !qualityWorse &&
    ((overall.accuracy.ci95[0] > 0 && overall.strandedPer100.ci95[1] <= EPSILON.strandedPer100) ||
      (overall.strandedPer100.ci95[1] < 0 && overall.accuracy.ci95[0] >= -EPSILON.accuracy))
  const latWorse = overall.delegationMsMean.ci95[0] != null && overall.delegationMsMean.ci95[0] > 0
  const costWorse =
    overall.dollarsPer100Turns.ci95[0] != null && overall.dollarsPer100Turns.ci95[0] > 0
  const latBetter = overall.delegationMsMean.ci95[1] != null && overall.delegationMsMean.ci95[1] < 0
  const costBetter =
    overall.dollarsPer100Turns.ci95[1] != null && overall.dollarsPer100Turns.ci95[1] < 0

  let verdict = 'keep-inconclusive'
  if (qualityWorse) verdict = 'reject-worse'
  else if (qualityEquivalent) {
    if ((latBetter || costBetter) && !latWorse && !costWorse) verdict = 'adopt-frugal'
    else if (latWorse || costWorse) verdict = 'keep-current'
    else verdict = 'equivalent-keep-current'
  } else if (qualityBetter) {
    verdict = latWorse || costWorse ? 'escalate-tradeoff' : 'adopt-better'
  }

  return {
    candidate: values.candidate,
    parent: values.parent,
    parameters: { seed: SEED, draws: DRAWS, epsilon: EPSILON },
    readings: { candidate: readingsOf(cand, familyOf), parent: readingsOf(parent, familyOf) },
    overall,
    quality: {
      equivalent: qualityEquivalent,
      better: qualityBetter,
      worse: qualityWorse,
      sliceGuardHolds,
    },
    resources: { latencyBetter: latBetter, latencyWorse: latWorse, costBetter, costWorse },
    verdict,
    slices,
    underpoweredSlices,
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      obs: { type: 'string' },
      scripts: { type: 'string' },
      difficulty: { type: 'string' },
      candidate: { type: 'string' },
      parent: { type: 'string' },
      out: { type: 'string' },
      verify: { type: 'string' },
    },
  })
  for (const need of ['obs', 'scripts', 'candidate', 'parent'])
    if (!values[need]) throw new Error(`--${need} is required`)
  const text = JSON.stringify(compareArms(values), null, 1) + '\n'
  if (values.verify) {
    const same = readFileSync(values.verify, 'utf8') === text
    console.log(same ? 'comparison identical' : 'comparison DIFFERS')
    process.exit(same ? 0 : 1)
  }
  if (!values.out) throw new Error('--out or --verify is required')
  writeFileSync(values.out, text)
  const res = JSON.parse(text)
  const pct = x => (x == null ? '—' : `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)} pp`)
  console.log(
    `${res.candidate} vs ${res.parent}: verdict=${res.verdict}  Δacc=${pct(res.overall.accuracy.delta)} [${pct(res.overall.accuracy.ci95[0])}, ${pct(res.overall.accuracy.ci95[1])}]  Δstranded/100=${res.overall.strandedPer100.delta.toFixed(2)}  sliceGuard=${res.quality.sliceGuardHolds}`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) main()
