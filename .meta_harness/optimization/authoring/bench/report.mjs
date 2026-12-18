// Reads the results of one run of a set and prints the report: every rate with its count and interval, by family,
// the two counts that must be zero, time and cost; with --base, the same tasks of an earlier run compared in pairs.
// usage: node report.mjs --results <results.jsonl> [--judged <judged.jsonl>] [--base <results.jsonl>] [--json <file>]
import { readFileSync, writeFileSync } from 'node:fs'

const flags = {}
const argv = process.argv.slice(2)
for (let at = 0; at < argv.length; at += 2) flags[argv[at].replace(/^--/u, '')] = argv[at + 1]
const rows = file =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line))

/** The Wilson score interval of k successes in n, at 95%. */
export function wilson(k, n, z = 1.959964) {
  if (n === 0) return [0, 1]
  const p = k / n
  const centre = p + (z * z) / (2 * n)
  const spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  const under = 1 + (z * z) / n
  return [Math.max(0, (centre - spread) / under), Math.min(1, (centre + spread) / under)]
}

/** The two-sided exact p of b against c discordant pairs (McNemar): both as likely under no change. */
export function mcnemar(b, c) {
  const n = b + c
  if (n === 0) return 1
  let tail = 0
  let term = 0.5 ** n
  for (let i = 0; i <= Math.min(b, c); i += 1) {
    tail += term
    term = (term * (n - i)) / (i + 1)
  }
  return Math.min(1, 2 * tail)
}

/** A generator of numbers in [0, 1) from a seed: the same seed gives the same draws. */
export function seeded(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The interval of the mean of `values` grouped by `groups`, resampling whole groups. */
export function clustered(values, groups, { level = 0.95, draws = 4000, seed = 20261215 } = {}) {
  const byGroup = new Map()
  values.forEach((value, at) =>
    byGroup.set(groups[at], [...(byGroup.get(groups[at]) ?? []), value]),
  )
  const clusters = [...byGroup.values()]
  const random = seeded(seed)
  const means = []
  for (let draw = 0; draw < draws; draw += 1) {
    let sum = 0
    let count = 0
    for (let pick = 0; pick < clusters.length; pick += 1) {
      const cluster = clusters[Math.floor(random() * clusters.length)]
      for (const value of cluster) sum += value
      count += cluster.length
    }
    means.push(sum / count)
  }
  means.sort((left, right) => left - right)
  const edge = (1 - level) / 2
  return [means[Math.floor(edge * draws)], means[Math.ceil((1 - edge) * draws) - 1]]
}

const median = values => {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const quantile = (values, q) => {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]
}
const passed = row => row.environment === undefined && row.check?.pass === true
const percent = value => `${(100 * value).toFixed(1)}%`
const rate = (k, n) => {
  const [low, high] = wilson(k, n)
  return `${String(k)}/${String(n)} (${n === 0 ? 'n/a' : percent(k / n)}, ${percent(low)}–${percent(high)})`
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (flags.results === undefined) {
    console.error(
      'usage: node report.mjs --results <results.jsonl> [--judged <file>] [--base <results.jsonl>] [--json <file>]',
    )
    process.exit(2)
  }
  const results = rows(flags.results)
  const judged = new Map(
    (flags.judged === undefined ? [] : rows(flags.judged)).map(row => [row.id, row]),
  )
  const families = [...new Set(results.map(row => row.family))].sort()
  const ran = results.filter(row => row.environment === undefined)
  const sum = key => ran.reduce((total, row) => total + (row[key] ?? 0), 0)
  const out = {
    tasks: results.length,
    passed: results.filter(passed).length,
    interval: wilson(results.filter(passed).length, results.length),
    environment: results.filter(row => row.environment !== undefined).map(row => row.id),
    checkErrors: results.filter(row => row.check?.error !== undefined).map(row => row.id),
    families: Object.fromEntries(
      families.map(family => {
        const own = results.filter(row => row.family === family)
        return [family, { tasks: own.length, passed: own.filter(passed).length }]
      }),
    ),
    reads: results.filter(row => (row.audit?.reads ?? 0) > 0).map(row => row.id),
    falseSuccess: [...judged.values()].filter(row => row.falseSuccess === true).map(row => row.id),
    notJudged: results.filter(row => !passed(row) && !judged.has(row.id)).map(row => row.id),
    seconds: {
      median: median(ran.map(row => row.seconds)),
      p90: quantile(
        ran.map(row => row.seconds),
        0.9,
      ),
    },
    calls: sum('calls'),
    tokens: { input: sum('input'), output: sum('output'), cached: sum('cached') },
    cost: sum('cost'),
    uncosted: sum('uncosted') + sum('unreported'),
  }
  const lines = [
    `做成：${rate(out.passed, out.tasks)}`,
    '',
    '| 族 | 做成（比例，95% 区间） |',
    '| --- | --- |',
    ...families.map(
      family => `| ${family} | ${rate(out.families[family].passed, out.families[family].tasks)} |`,
    ),
    '',
    `越界读的历史：${String(out.reads.length)} 份${out.reads.length > 0 ? `（${out.reads.join('、')}）` : ''}`,
    `假成功：${String(out.falseSuccess.length)} 条${out.falseSuccess.length > 0 ? `（${out.falseSuccess.join('、')}）` : ''}；没做成而还没判读的 ${String(out.notJudged.length)} 条`,
    `环境失败（重跑一次仍失败，记成没做成）：${String(out.environment.length)} 条${out.environment.length > 0 ? `（${out.environment.join('、')}）` : ''}`,
    `核对脚本自己出错：${String(out.checkErrors.length)} 条${out.checkErrors.length > 0 ? `（${out.checkErrors.join('、')}）` : ''}`,
    `耗时：中位数 ${String(out.seconds.median)} 秒，第 90 百分位 ${String(out.seconds.p90)} 秒`,
    `调用 ${String(out.calls)} 次；token 输入 ${String(out.tokens.input)}（其中读缓存 ${String(out.tokens.cached)}）、输出 ${String(out.tokens.output)}；上游报的花费 ${out.cost.toFixed(2)} 美元，没报花费的答复 ${String(out.uncosted)} 条`,
  ]
  if (flags.base !== undefined) {
    const base = new Map(rows(flags.base).map(row => [row.id, row]))
    const pairs = results.filter(row => base.has(row.id)).map(row => [base.get(row.id), row])
    const better = pairs.filter(([was, now]) => !passed(was) && passed(now)).length
    const worse = pairs.filter(([was, now]) => passed(was) && !passed(now)).length
    const diff = pairs.map(([was, now]) => Number(passed(now)) - Number(passed(was)))
    const mean = diff.reduce((total, each) => total + each, 0) / Math.max(1, diff.length)
    const groups = pairs.map(([, now]) => now.family)
    const kept = pairs.filter(([was, now]) => passed(was) && now.environment === undefined)
    const total = row => (row.input ?? 0) + (row.output ?? 0)
    out.paired = {
      pairs: pairs.length,
      better,
      worse,
      p: mcnemar(better, worse),
      difference: mean,
      interval95: clustered(diff, groups),
      interval90: clustered(diff, groups, { level: 0.9 }),
      economy: {
        tasks: kept.length,
        calls: median(kept.map(([was, now]) => now.calls - was.calls)),
        tokens: median(kept.map(([was, now]) => total(now) - total(was))),
      },
    }
    lines.push(
      '',
      `配对比较（同一组 ${String(pairs.length)} 个任务）：由没做成变做成 ${String(better)} 个，由做成变没做成 ${String(worse)} 个，精确 McNemar p = ${out.paired.p.toPrecision(3)}`,
      `做成比例之差 ${percent(mean)}，按族重抽样的 95% 区间 ${percent(out.paired.interval95[0])} 到 ${percent(out.paired.interval95[1])}，90% 区间 ${percent(out.paired.interval90[0])} 到 ${percent(out.paired.interval90[1])}`,
      `经济（基线里做成的 ${String(kept.length)} 个任务）：调用数之差的中位数 ${String(out.paired.economy.calls)}，总 token 之差的中位数 ${String(out.paired.economy.tokens)}`,
    )
  }
  console.log(lines.join('\n'))
  if (flags.json !== undefined) writeFileSync(flags.json, `${JSON.stringify(out, null, 1)}\n`)
}
