#!/usr/bin/env node
// Error budget of an arm (`--arm`, default `current`) compared against the upper-bound arm (`--upper`, default `upper`),
// partitioning every wrong turn into five mutually exclusive serial-chain buckets whose sum equals total wrong turns
// (problem.md "误差预算", card #2331 C6). Small buckets (<= 15 turns) list every case; larger buckets group by pattern
// and sample deterministically.
// Usage: node budget.mjs --obs <observations.jsonl> --scripts <scripts.jsonl> --out <budget.json> [--md <budget.md>]
//        node budget.mjs --obs ... --scripts ... --verify <budget.json>
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { correct } from './readings.mjs'

export const BUCKETS = [
  { key: 'hearing', name: '听清：上游或合成语音失真' },
  { key: 'decision_write_overlap', name: '决定（harness）：旁路写入打断决策窗口' },
  {
    key: 'decision_disclosure_gap',
    name: '决定（harness）：能力交代缺失（上界仍可救回的无写入轮）',
  },
  { key: 'decision_model_intrinsic', name: '决定（模型自身）：上界条件下同样出错' },
  { key: 'delivery_or_protocol', name: '交出/办成/说出：静默、超时或观测未决' },
]

export function buildBudget(values) {
  const scripts = new Map(
    readFileSync(values.scripts, 'utf8')
      .trim()
      .split('\n')
      .map(l => JSON.parse(l))
      .map(s => [s.id, s]),
  )
  const obs = readFileSync(values.obs, 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.parse(l))
  const armRows = obs.filter(r => r.arm === values.arm)
  const upperByTurn = new Map()
  for (const r of obs.filter(x => x.arm === values.upper)) {
    const k = `${r.script}#${r.turn}`
    if (!upperByTurn.has(k)) upperByTurn.set(k, [])
    upperByTurn.get(k).push(r)
  }
  const deferByTurn = new Map()
  for (const r of obs.filter(x => x.arm === values.defer)) {
    const k = `${r.script}#${r.turn}`
    if (!deferByTurn.has(k)) deferByTurn.set(k, [])
    deferByTurn.get(k).push(r)
  }

  const wrong = armRows.filter(r => !correct(r))
  const grouped = Object.fromEntries(BUCKETS.map(b => [b.key, []]))

  for (const row of wrong) {
    const script = scripts.get(row.script)
    const turn = script.turns[row.turn]
    const hasWrite = script.events.some(e => e.turn === row.turn)
    const up = upperByTurn.get(`${row.script}#${row.turn}`) ?? []
    const upPassRate = up.length === 0 ? 0 : up.filter(correct).length / up.length
    const def = deferByTurn.get(`${row.script}#${row.turn}`) ?? []
    const defPassRate = def.length === 0 ? null : def.filter(correct).length / def.length

    let bucket
    if (['failed', 'silent', 'disputed', 'unjudged'].includes(row.observed)) {
      bucket = 'delivery_or_protocol'
    } else if (turn.misheard === true || (row.caller ?? '').trim() === '') {
      bucket = 'hearing'
    } else if (hasWrite && upPassRate >= 0.5) {
      bucket = 'decision_write_overlap'
    } else if (!hasWrite && upPassRate > 0.5) {
      bucket = 'decision_disclosure_gap'
    } else {
      bucket = 'decision_model_intrinsic'
    }
    grouped[bucket].push({
      key: row.key,
      script: row.script,
      turn: turn.id,
      lang: script.lang,
      world: script.world.k,
      rule: row.label.rule,
      expected: row.label.tag,
      observed: row.observed,
      hasWrite,
      writeClass: script.events.find(e => e.turn === row.turn)?.key ?? null,
      upperPassRate: Number(upPassRate.toFixed(2)),
      deferPassRate: defPassRate === null ? null : Number(defPassRate.toFixed(2)),
      text: turn.text,
      callerHeard: row.caller ?? '',
      assistantSaid: (row.said ?? '').slice(0, 180),
    })
  }

  const sumBuckets = Object.values(grouped).reduce((s, list) => s + list.length, 0)
  if (sumBuckets !== wrong.length)
    throw new Error(`bucket sum ${sumBuckets} !== wrong ${wrong.length}`)

  const summary = BUCKETS.map(({ key, name }) => {
    const items = grouped[key]
    if (items.length <= 15) {
      return {
        key,
        name,
        count: items.length,
        shareOfWrong: wrong.length === 0 ? 0 : Number((items.length / wrong.length).toFixed(4)),
        shareOfAllTurns: Number((items.length / armRows.length).toFixed(4)),
        mode: 'exhaustive',
        cases: items,
      }
    }
    const byPattern = new Map()
    for (const item of items) {
      const p = `${item.rule} -> ${item.observed}`
      if (!byPattern.has(p)) byPattern.set(p, [])
      byPattern.get(p).push(item)
    }
    const patterns = [...byPattern.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([pattern, list]) => ({
        pattern,
        count: list.length,
        langs: [...new Set(list.map(x => x.lang))].sort(),
        samples: list.slice(0, 4),
      }))
    return {
      key,
      name,
      count: items.length,
      shareOfWrong: Number((items.length / wrong.length).toFixed(4)),
      shareOfAllTurns: Number((items.length / armRows.length).toFixed(4)),
      mode: 'grouped-and-sampled',
      patterns,
    }
  })

  return {
    arm: values.arm,
    upperArm: values.upper,
    deferArm: values.defer,
    totalTurns: armRows.length,
    wrongTurns: wrong.length,
    bucketSum: sumBuckets,
    partitionExact: sumBuckets === wrong.length,
    buckets: summary,
  }
}

export function renderMarkdown(budget) {
  const lines = [
    `# 误差预算（\`${budget.arm}\` 对比上界 \`${budget.upperArm}\`）`,
    '',
    `总轮数：${budget.totalTurns}；出错轮数：${budget.wrongTurns}（${((100 * budget.wrongTurns) / (budget.totalTurns || 1)).toFixed(1)}%）；五桶合计：${budget.bucketSum}（与总错数逐条相等）。`,
    '',
    '| 桶 | 错轮数 | 占全部错轮 | 占全部轮 | 展开方式 |',
    '| --- | --- | --- | --- | --- |',
  ]
  for (const b of budget.buckets) {
    lines.push(
      `| ${b.name} | ${b.count} | ${(100 * b.shareOfWrong).toFixed(1)}% | ${(100 * b.shareOfAllTurns).toFixed(2)}% | ${b.mode === 'exhaustive' ? '逐例全列' : '按模式归纳并抽样'} |`,
    )
  }
  for (const b of budget.buckets) {
    if (b.count === 0) continue
    lines.push('', `## ${b.name}（${b.count} 轮）`, '')
    if (b.mode === 'exhaustive') {
      for (const c of b.cases) {
        lines.push(
          `- \`${c.key}\`（${c.lang}，${c.rule} 期望 \`${c.expected}\` → 实测 \`${c.observed}\`，上界通过率 ${c.upperPassRate}）：「${c.text}」→ 助手：「${c.assistantSaid}」`,
        )
      }
    } else {
      for (const p of b.patterns) {
        lines.push(`### 模式 \`${p.pattern}\`：${p.count} 轮（语种：${p.langs.join(', ')}）`, '')
        for (const c of p.samples) {
          lines.push(
            `- \`${c.key}\`（${c.lang}${c.writeClass ? `，写入 \`${c.writeClass}\`` : ''}，上界通过率 ${c.upperPassRate}${c.deferPassRate != null ? `，推迟通过率 ${c.deferPassRate}` : ''}）：「${c.text}」→ 助手：「${c.assistantSaid}」`,
          )
        }
        lines.push('')
      }
    }
  }
  return lines.join('\n') + '\n'
}

function main() {
  const { values } = parseArgs({
    options: {
      obs: { type: 'string' },
      scripts: { type: 'string' },
      arm: { type: 'string', default: 'current' },
      upper: { type: 'string', default: 'upper' },
      defer: { type: 'string', default: 'defer' },
      out: { type: 'string' },
      md: { type: 'string' },
      verify: { type: 'string' },
    },
  })
  for (const need of ['obs', 'scripts']) if (!values[need]) throw new Error(`--${need} is required`)
  const budget = buildBudget(values)
  const text = JSON.stringify(budget, null, 1) + '\n'
  if (values.verify) {
    const same = readFileSync(values.verify, 'utf8') === text && budget.partitionExact
    console.log(
      same
        ? `budget verified (${budget.wrongTurns}/${budget.totalTurns} wrong, 5 buckets sum to ${budget.bucketSum})`
        : 'budget DIFFERS',
    )
    process.exit(same ? 0 : 1)
  }
  if (!values.out) throw new Error('--out or --verify is required')
  writeFileSync(values.out, text)
  if (values.md) writeFileSync(values.md, renderMarkdown(budget))
  console.log(
    `budget written: ${budget.wrongTurns}/${budget.totalTurns} wrong -> ${budget.buckets.map(b => `${b.key}:${b.count}`).join(', ')}`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) main()
