import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { decisionsOf } from './data.mjs'
import {
  ANCHOR,
  SPLITS,
  outcomesOf,
  family,
  split,
  langOf,
  kindOf,
  difficultyOf,
  userClassOf,
  familyOf,
  callResourceOf,
  solvabilityOf,
} from './readings.mjs'

const [candPath, ...flags] = process.argv.slice(2)
if (!candPath)
  throw new Error(
    'usage: node bench/compare.mjs <candidate.mjs> [--parent <parent.mjs>] [--split <tuning|holdout|fresh|legacy475>] [--calls-dir <dir>] [--items <items.json>] [--epsilon <e>] [--json <file>]',
  )
const flag = name => (flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined)
const epsilon = flag('--epsilon') === undefined ? null : Number(flag('--epsilon'))
const splitName = flag('--split') ?? 'tuning'
const parentPath = flag('--parent')
const callsDir = flag('--calls-dir')
const itemsPath = flag('--items')

const loadRule = async p => {
  const r = (await import(pathToFileURL(resolve(p)).href)).default
  if (typeof r?.name !== 'string' || r.seg === undefined || typeof r.policy?.pass !== 'function')
    throw new Error(`${p}: default export must be { name, seg, policy }`)
  return r
}
const candidate = await loadRule(candPath)
const parent = parentPath ? await loadRule(parentPath) : ANCHOR

function loadDirRows(dir, setLabel) {
  const itemsFile = resolve(
    itemsPath ?? new URL('../data/multilang/items.json', import.meta.url).pathname,
  )
  const itemMap = new Map(JSON.parse(readFileSync(itemsFile, 'utf8')).map(i => [i.id, i]))
  const runs = readdirSync(resolve(dir))
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => JSON.parse(readFileSync(join(resolve(dir), f), 'utf8')))
  return runs.map(run => {
    if (run.error !== null)
      throw new Error(`${dir}/${run.call?.id}: recorded error ${String(run.error)}`)
    const call = {
      round: setLabel,
      id: `${setLabel}:${run.call.id}`,
      run,
      q: { caller: 'end_call', model: 'farewell' },
      says: run.utterances.map(u => ({ ...u, label: itemMap.get(u.id) })),
    }
    return { set: setLabel, call, override: null, extra: decisionsOf(call) }
  })
}

const baseTarget = SPLITS[splitName]
if (!baseTarget) throw new Error(`unknown split ${splitName}`)
if (baseTarget.length === 0) throw new Error(`split ${splitName} has 0 loaded calls`)
const candSplit = flag('--cand-split')
const candTarget = callsDir ? loadDirRows(callsDir, baseTarget[0].set) : (candSplit ?? splitName)

const outAnchor = outcomesOf(ANCHOR, splitName)
const outParent = parent === ANCHOR ? outAnchor : outcomesOf(parent, splitName)
const outCand = outcomesOf(candidate, candTarget)

function clusteredBootstrap(items, seed0 = 2163) {
  if (items.length === 0)
    return {
      mean: null,
      ci90: [null, null],
      ci95: [null, null],
      pGreater0: null,
      changed: 0,
      n: 0,
      clusters: 0,
    }
  const byCluster = new Map()
  for (const { cluster, diff } of items) {
    const cur = byCluster.get(cluster) ?? { sum: 0, count: 0 }
    cur.sum += diff
    cur.count += 1
    byCluster.set(cluster, cur)
  }
  const groups = [...byCluster.values()]
  let seed = seed0
  const u = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296
  const draws = []
  for (let i = 0; i < 10000; i += 1) {
    let num = 0
    let den = 0
    for (let g = 0; g < groups.length; g += 1) {
      const w = -Math.log(u() || 1e-12)
      num += w * groups[g].sum
      den += w * groups[g].count
    }
    draws.push(num / den)
  }
  draws.sort((x, y) => x - y)
  const mean = items.reduce((a, b) => a + b.diff, 0) / items.length
  const pGreater0 = draws.filter(x => x > 0).length / 10000
  const pLessEq0 = draws.filter(x => x <= 0).length / 10000
  return {
    mean,
    low: draws[250],
    high: draws[9749],
    ci90: [draws[500], draws[9499]],
    ci95: [draws[250], draws[9749]],
    pWorse: pGreater0,
    pNotWorse: pLessEq0,
    changed: items.filter(x => x.diff !== 0).length,
    n: items.length,
    clusters: groups.length,
  }
}

const costOf = o => (o.kind === 'early' ? 10 : o.kind === 'missed' ? 1 : 0)
const cutIndOf = o => (o.kind === 'right' && o.modelReplyCut ? 100 : 0)

function comparePair(refOuts, refRule, newOuts, newRule) {
  const refByCall = new Map(refOuts.map(o => [o.call, o]))
  const quality = clusteredBootstrap(
    newOuts.map(o => {
      const r = refByCall.get(o.call)
      return { cluster: familyOf(o), diff: costOf(o) - costOf(r) }
    }),
  )
  const replyCutPctPoints = clusteredBootstrap(
    newOuts.map(o => {
      const r = refByCall.get(o.call)
      return { cluster: familyOf(o), diff: cutIndOf(o) - cutIndOf(r) }
    }),
  )
  const bothRight = newOuts.filter(
    o => o.kind === 'right' && refByCall.get(o.call).kind === 'right',
  )
  const latencyMs = clusteredBootstrap(
    bothRight.map(o => ({ cluster: familyOf(o), diff: o.latency - refByCall.get(o.call).latency })),
  )
  const decisionTokensPerCall = clusteredBootstrap(
    newOuts.map(o => {
      const r = refByCall.get(o.call)
      return {
        cluster: familyOf(o),
        diff: callResourceOf(o, newRule).preHangTokens - callResourceOf(r, refRule).preHangTokens,
      }
    }),
  )
  return { quality, replyCutPctPoints, latencyMs, decisionTokensPerCall }
}

const vsParentAll = comparePair(outParent, parent, outCand, candidate)
const vsAnchorAll =
  parent === ANCHOR ? vsParentAll : comparePair(outAnchor, ANCHOR, outCand, candidate)

const cellKey = o => `${langOf(o)}/${difficultyOf(o)}`
const kindCellKey = o => `${langOf(o)}/${kindOf(o)}`
const allLangDiffCells = [...new Set(outParent.map(cellKey))].sort()
const allLangKindCells = [...new Set(outParent.map(kindCellKey))].sort()

const byLangDiff = Object.fromEntries(
  allLangDiffCells.map(cell => [
    cell,
    comparePair(
      outParent.filter(o => cellKey(o) === cell),
      parent,
      outCand.filter(o => cellKey(o) === cell),
      candidate,
    ),
  ]),
)
const byLangKind = Object.fromEntries(
  allLangKindCells.map(cell => [
    cell,
    comparePair(
      outParent.filter(o => kindCellKey(o) === cell),
      parent,
      outCand.filter(o => kindCellKey(o) === cell),
      candidate,
    ),
  ]),
)

const underpoweredCells = Object.entries(byLangDiff)
  .filter(([, d]) => d.quality.n < 5)
  .map(([cell, d]) => ({ cell, n: d.quality.n, status: '不够' }))
const testableCells = Object.entries(byLangDiff)
  .filter(([, d]) => d.quality.n >= 5)
  .map(([cell, d]) => ({
    cell,
    n: d.quality.n,
    mean: d.quality.mean,
    ci95: d.quality.ci95,
    pNotWorse: d.quality.pNotWorse,
  }))
  .sort((a, b) => a.pNotWorse - b.pNotWorse)
const M = testableCells.length
const holmWorseCells = []
for (let k = 0; k < M; k += 1) {
  const alphaK = 0.025 / (M - k)
  if (testableCells[k].mean > 0 && testableCells[k].pNotWorse < alphaK)
    holmWorseCells.push(testableCells[k].cell)
  else break
}

function protocolVerdict(vsP, vsA) {
  if (epsilon === null)
    return {
      qualityStatus: 'epsilon_not_fixed',
      latencyStatus: 'interval_only',
      tokenStatus: 'interval_only',
      decision: 'interval_only',
    }
  const q = vsP.quality
  const cut = vsP.replyCutPctPoints
  const anchorDrift = vsA.quality.ci95[0] > epsilon
  let qualityStatus
  if (q.ci95[0] > 0 || cut.ci95[0] > 2.0 || holmWorseCells.length > 0 || anchorDrift)
    qualityStatus = 'worse'
  else if (q.ci90[0] >= -epsilon && q.ci90[1] <= epsilon && vsA.quality.ci90[1] <= epsilon)
    qualityStatus = 'equivalent'
  else if (q.ci95[1] < 0) qualityStatus = 'better'
  else qualityStatus = 'inconclusive'

  const resStatus = (d, noiseFloor) =>
    d.n === 0
      ? 'neutral'
      : d.ci95[1] < -noiseFloor
        ? 'saves'
        : d.ci95[0] > noiseFloor
          ? 'costs_more'
          : 'neutral'
  const latencyStatus = resStatus(vsP.latencyMs, 15)
  const tokenStatus = resStatus(vsP.decisionTokensPerCall, 250)

  let decision
  if (qualityStatus === 'worse') decision = 'reject (worse quality or cell/anchor guardrail failed)'
  else if (qualityStatus === 'inconclusive') decision = 'keep_current (inconclusive quality)'
  else if (qualityStatus === 'better') {
    decision =
      latencyStatus !== 'costs_more' && tokenStatus !== 'costs_more'
        ? 'adopt (better quality, no costlier resource)'
        : 'tradeoff_owner (better quality, higher resource)'
  } else {
    const anySaves = latencyStatus === 'saves' || tokenStatus === 'saves'
    const anyCosts = latencyStatus === 'costs_more' || tokenStatus === 'costs_more'
    decision =
      anySaves && !anyCosts
        ? 'adopt (equivalent quality, saves resource)'
        : anySaves && anyCosts
          ? 'tradeoff_owner (equivalent quality, conflicting resources)'
          : 'keep_current (equivalent quality, no net resource saving)'
  }
  return {
    qualityStatus,
    latencyStatus,
    tokenStatus,
    holmWorseCells,
    underpoweredCells,
    anchorDrift,
    decision,
  }
}

const verdict = protocolVerdict(vsParentAll, vsAnchorAll)
const cellsReading = (outs, rule) => ({
  all: family(outs, rule),
  byLanguage: split(outs, langOf, rule),
  byDifficulty: split(outs, difficultyOf, rule),
  byLanguageAndDifficulty: split(outs, cellKey, rule),
  byLanguageAndKind: split(outs, kindCellKey, rule),
  byUserClass: split(outs, userClassOf, rule),
  solvability: solvabilityOf(outs),
})

const out = {
  scorer: 'v2',
  split: splitName,
  work: { calls: outCand.length, clusters: vsParentAll.quality.clusters, errors: 0 },
  anchor: ANCHOR.name,
  parent: parent.name,
  candidate: candidate.name,
  epsilon,
  verdict,
  vsParent: vsParentAll,
  vsAnchor: vsAnchorAll,
  pairedByLangDifficulty: byLangDiff,
  pairedByLangKind: byLangKind,
  readings: {
    parent: cellsReading(outParent, parent),
    candidate: cellsReading(outCand, candidate),
  },
}

const jsonOut = flag('--json')
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(out, null, 1) + '\n')

const r3 = x => (x === null ? 'n/a' : x.toFixed(3))
console.log(
  `work: calls=${out.work.calls} clusters=${out.work.clusters} errors=${out.work.errors} split=${out.split}`,
)
console.log(`parent:    ${parent.name}`)
console.log(`candidate: ${candidate.name}`)
const q = vsParentAll.quality
const l = vsParentAll.latencyMs
const tk = vsParentAll.decisionTokensPerCall
const ct = vsParentAll.replyCutPctPoints
console.log(
  `Δ cost/call: ${r3(q.mean)} [90%: ${r3(q.ci90[0])}, ${r3(q.ci90[1])}] [95%: ${r3(q.ci95[0])}, ${r3(q.ci95[1])}] (${q.changed} calls changed)`,
)
console.log(`Δ replyCut:  ${r3(ct.mean)} pp [95%: ${r3(ct.ci95[0])}, ${r3(ct.ci95[1])}]`)
console.log(
  `Δ deadAir:   ${l.mean === null ? 'n/a' : `${Math.round(l.mean)} ms [95%: ${Math.round(l.ci95[0])}, ${Math.round(l.ci95[1])}] on ${l.n}`}`,
)
console.log(
  `Δ preTok:    ${Math.round(tk.mean)} tok/call [95%: ${Math.round(tk.ci95[0])}, ${Math.round(tk.ci95[1])}]`,
)
console.log(
  `verdict:     quality=${verdict.qualityStatus} latency=${verdict.latencyStatus} tokens=${verdict.tokenStatus} holmWorse=[${verdict.holmWorseCells.join(',')}] underpowered=${verdict.underpoweredCells.length} => ${verdict.decision}`,
)
for (const [side, f] of [
  ['parent', out.readings.parent.all],
  ['candidate', out.readings.candidate.all],
]) {
  console.log(
    `${side.padEnd(10)} cost=${f.algorithm.cost} (${f.algorithm.costPerCall}/call, e=${f.algorithm.early} m=${f.algorithm.missed} r=${f.algorithm.right} P=${f.algorithm.precision}% R=${f.algorithm.recall}%) | cut=${f.product.modelReplyCutPer100Hangups}% extErr=${f.product.externalAgentErrorPer100Calls}% | p50=${f.latency.deadAirMsP50}ms p90=${f.latency.deadAirMsP90}ms | tok=${f.resources.decisionInputTokensPerCallPreHang} ($${f.resources.decisionUsdPer100CallsPreHang}/100)`,
  )
}
