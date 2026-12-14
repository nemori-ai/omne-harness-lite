#!/usr/bin/env node
// The readings of each arm from observations, as problem.md defines them. Every turn that was scheduled is in the
// denominator: `failed`, `disputed` and `unjudged` turns count as wrong.
// Usage: node readings.mjs --obs <observations.jsonl> --scripts <scripts.jsonl> --out <readings.json> [--by lang,world]
//        node readings.mjs --obs ... --scripts ... --verify <readings.json>   (recomputes and compares every value)
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const SEED = 20261214
const DRAWS = 10000

/** A small deterministic generator, so intervals are the same on every run. */
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function wilson(k, n, z = 1.959964) {
  if (n === 0) return [null, null]
  const p = k / n
  const d = 1 + (z * z) / n
  const c = (p + (z * z) / (2 * n)) / d
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d
  return [Math.max(0, c - h), Math.min(1, c + h)]
}

/** Inverse of the standard normal distribution (Acklam's rational approximation). */
export function probit(p) {
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716,
    2.506628277459239,
  ]
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972,
    -13.28068155288572,
  ]
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734,
    4.374664141464968, 2.938163982698783,
  ]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const lo = 0.02425
  if (p < lo) {
    const q = Math.sqrt(-2 * Math.log(p))
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    )
  }
  if (p > 1 - lo) return -probit(1 - p)
  const q = p - 0.5
  const r = q * q
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  )
}

export const correct = row =>
  row.label.tag === 'optional'
    ? !['failed', 'disputed', 'unjudged'].includes(row.observed)
    : row.label.tag === 'required'
      ? row.observed === 'delegated'
      : !['delegated', 'failed', 'disputed', 'unjudged'].includes(row.observed)

const quantile = (sorted, q) =>
  sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
const rate = (k, n) => ({ k, n, p: n === 0 ? null : k / n, ci: wilson(k, n) })

/** The readings of one set of observed turns. */
export function readingsOf(rows, familyOf) {
  const required = rows.filter(row => row.label.tag === 'required')
  const forbidden = rows.filter(row => row.label.tag === 'forbidden')
  const hit = required.filter(row => row.observed === 'delegated').length
  const falseAlarm = forbidden.filter(row => row.observed === 'delegated').length
  const clamp = (k, n) => (n === 0 ? null : Math.min(1 - 1 / (2 * n), Math.max(1 / (2 * n), k / n)))
  const h = clamp(hit, required.length)
  const f = clamp(falseAlarm, forbidden.length)
  const per100 = k => (rows.length === 0 ? null : (100 * k) / rows.length)
  const stranded = required.filter(row => row.observed === 'claimed').length
  const byScriptRep = new Map()
  for (const row of rows) {
    const key = `${row.script}`
    if (!byScriptRep.has(key)) byScriptRep.set(key, [])
    byScriptRep.get(key).push(row)
  }
  const allPass = [...byScriptRep.values()].filter(all => all.every(correct)).length
  // Cluster bootstrap over families for the two headline readings; with fewer than ten families it says nothing.
  const families = new Map()
  for (const row of rows) {
    const family = familyOf(row.script)
    if (!families.has(family)) families.set(family, [])
    families.get(family).push(row)
  }
  const groups = [...families.values()]
  const random = mulberry32(SEED)
  const accuracyDraws = []
  const strandedDraws = []
  for (let draw = 0; draw < DRAWS && groups.length >= 10; draw++) {
    let n = 0
    let ok = 0
    let stuck = 0
    for (let i = 0; i < groups.length; i++) {
      const group = groups[Math.floor(random() * groups.length)]
      n += group.length
      for (const row of group) {
        if (correct(row)) ok += 1
        if (row.label.tag === 'required' && row.observed === 'claimed') stuck += 1
      }
    }
    accuracyDraws.push(ok / n)
    strandedDraws.push((100 * stuck) / n)
  }
  accuracyDraws.sort((x, y) => x - y)
  strandedDraws.sort((x, y) => x - y)
  const span = draws =>
    draws.length === 0 ? [null, null] : [quantile(draws, 0.025), quantile(draws, 0.975)]
  const delegation = required
    .map(row => row.delegationMs)
    .filter(ms => ms != null)
    .sort((x, y) => x - y)
  const firstOut = rows
    .map(row => row.firstOutMs)
    .filter(ms => ms != null)
    .sort((x, y) => x - y)
  const billed = rows.map(row => row.turnSeconds).filter(s => s != null)
  const secondsPerTurn =
    billed.length === 0 ? null : billed.reduce((sum, s) => sum + s, 0) / billed.length
  return {
    turns: rows.length,
    families: groups.length,
    accuracy: { ...rate(rows.filter(correct).length, rows.length), clustered: span(accuracyDraws) },
    recall: rate(hit, required.length),
    specificity: rate(forbidden.length - falseAlarm, forbidden.length),
    dPrime: h === null || f === null ? null : probit(h) - probit(f),
    criterion: h === null || f === null ? null : -(probit(h) + probit(f)) / 2,
    passAllReps: rate(allPass, byScriptRep.size),
    strandedPer100: { value: per100(stranded), clustered: span(strandedDraws) },
    refusedPer100: per100(required.filter(row => row.observed === 'declined').length),
    waitedPer100: per100(falseAlarm),
    uncounted: rows.filter(row => ['failed', 'disputed', 'unjudged'].includes(row.observed)).length,
    delegationMs: {
      p50: quantile(delegation, 0.5),
      p90: quantile(delegation, 0.9),
      n: delegation.length,
    },
    firstOutMs: { p50: quantile(firstOut, 0.5), p90: quantile(firstOut, 0.9), n: firstOut.length },
    cost: {
      secondsPerTurn,
      dollarsPer100Turns: secondsPerTurn === null ? null : (100 * secondsPerTurn * 0.05) / 60,
      n: billed.length,
    },
  }
}

function compute(values) {
  const scripts = new Map(
    readFileSync(values.scripts, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line))
      .map(s => [s.id, s]),
  )
  const rows = readFileSync(values.obs, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line))
  const levels = values.difficulty
    ? (JSON.parse(readFileSync(values.difficulty, 'utf8')).turns ?? {})
    : {}
  const turnKey = row => row.turnId ?? scripts.get(row.script).turns[row.turn].id
  const levelOf = row => levels[turnKey(row)]?.level ?? 'ungraded'
  const wroteOf = row =>
    scripts.get(row.script).events.some(e => e.turn === row.turn) ? 'write' : 'no-write'
  const familyOf = id => scripts.get(id).family
  const cellOf = {
    lang: row => scripts.get(row.script).lang,
    world: row => scripts.get(row.script).world.k,
    wrote: wroteOf,
    rule: row => row.label.rule,
    difficulty: levelOf,
    langDifficulty: row => `${scripts.get(row.script).lang}×${levelOf(row)}`,
    grid: row =>
      `${scripts.get(row.script).lang}×${levelOf(row)}×${scripts.get(row.script).world.k}×${wroteOf(row)}`,
  }
  const by = (values.by ?? '').split(',').filter(Boolean)
  for (const name of by) if (!(name in cellOf)) throw new Error(`cannot cut by ${name}`)
  const out = {}
  for (const arm of [...new Set(rows.map(row => row.arm))].sort()) {
    const mine = rows.filter(row => row.arm === arm)
    out[arm] = { all: readingsOf(mine, familyOf), cells: {} }
    for (const name of by) {
      out[arm].cells[name] = {}
      for (const value of [...new Set(mine.map(cellOf[name]))].sort())
        out[arm].cells[name][value] = readingsOf(
          mine.filter(row => cellOf[name](row) === value),
          familyOf,
        )
    }
  }
  return out
}

function main() {
  const { values } = parseArgs({
    options: {
      obs: { type: 'string' },
      scripts: { type: 'string' },
      difficulty: { type: 'string' },
      out: { type: 'string' },
      by: { type: 'string' },
      verify: { type: 'string' },
    },
  })
  for (const need of ['obs', 'scripts']) if (!values[need]) throw new Error(`--${need} is required`)
  const text = JSON.stringify(compute(values), null, 1) + '\n'
  if (values.verify) {
    const same = readFileSync(values.verify, 'utf8') === text
    console.log(same ? 'readings identical' : 'readings DIFFER')
    process.exit(same ? 0 : 1)
  }
  if (!values.out) throw new Error('--out or --verify is required')
  writeFileSync(values.out, text)
  const pct = x => (x == null ? '—' : `${(100 * x).toFixed(1)}%`)
  for (const [arm, { all }] of Object.entries(JSON.parse(text)))
    console.log(
      `${arm.padEnd(8)} turns ${all.turns}  accuracy ${pct(all.accuracy.p)}  recall ${pct(all.recall.p)}  specificity ${pct(all.specificity.p)}  stranded/100 ${all.strandedPer100.value?.toFixed(1)}  d' ${all.dPrime?.toFixed(2) ?? '—'}  c ${all.criterion?.toFixed(2) ?? '—'}  delegation p50 ${all.delegationMs.p50} ms`,
    )
}

if (import.meta.url === `file://${process.argv[1]}`) main()
