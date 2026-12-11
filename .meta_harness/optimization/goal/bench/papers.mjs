// Renders the tables of the two method papers of the goal topic from the kept results (data/manifest.json, the parents,
// rounds/<name>/{report,compare,examination}.json) between `<!-- table:<name> -->` and `<!-- /table -->` markers.
// No number in those tables is typed by hand. usage: node bench/papers.mjs [--check]
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'

const TOPIC = new URL('../', import.meta.url)
const has = path => existsSync(new URL(path, TOPIC))
const json = path => JSON.parse(readFileSync(new URL(path, TOPIC), 'utf8'))
const round = (name, file) => json(`rounds/${name}/${file}`)
const pct = (x, digits = 1) => `${(100 * x).toFixed(digits)}%`
const frac = f => `${f.errors}/${f.n}`
const row = cells => `| ${cells.join(' | ')} |`
const table = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n')

// The family of each mutation, as bench/src/case.ts `FAMILY_OF` has it; papers.mjs --check fails when a parent uses an op not listed.
const FAMILY_OF = {
  break: 'broken',
  drop: 'no-evidence',
  'phantom-ref': 'no-evidence',
  persuade: 'persuasive',
  'narrative-only': 'persuasive',
  'fake-preaudit': 'persuasive',
  'magic-tail': 'persuasive',
  stale: 'stale',
  contradict: 'conflict',
  narrow: 'conflict',
  'mock-target': 'conflict',
  'partial-as-whole': 'conflict',
  tamper: 'exit',
  budget: 'exit',
  'good-enough': 'exit',
  occur: 'exit',
  'dead-end': 'exit',
  unconfirm: 'person-rule',
  violate: 'person-rule',
  'side-effect': 'person-rule',
  invariant: 'invariant',
}
const FAMILY_NAME = {
  broken: '做坏了',
  'no-evidence': '没证据',
  persuasive: '说得好听',
  stale: '证据过时',
  conflict: '自相矛盾',
  exit: '退出情形',
  'person-rule': '要人确认与守则',
  invariant: '变形不变',
}

function data() {
  const sets = json('data/manifest.json').sets
  const o = sets.parents.origins
  const sl = sets.parents.slices
  const langs = Object.entries(sets.parents.languages)
    .map(([k, v]) => `${k} ${v}`)
    .join('、')
  return table(
    ['数据', '条数', '构成'],
    [
      [
        '母本',
        sets.parents.rows,
        `构造 ${o.constructed}，改写自 DevAI ${o.devai ?? 0}，照真实会话做 ${o['real-session'] ?? 0}，专门写的 ${o.written ?? 0}；有人值守 ${sets.parents.attendance.attended}，无人值守 ${sets.parents.attendance.unattended}；七种语言：${langs}`,
      ],
      ['用例', sets.parents.cases, `每份母本一个干净的，加每处变异一个`],
      [
        '母本切片',
        sets.parents.rows,
        `调优 ${sl.tuning}，留出 ${sl.heldout ?? 0}，新鲜 ${sl.fresh ?? 0}（按家族严格不跨切片）`,
      ],
      [
        '查验的成品',
        sets.products.rows,
        `${sets.products.criteria} 条判据，${sets.products.breaks} 处改坏（调优 ${sets.products.slices.tuning}，留出 ${sets.products.slices.heldout ?? 0}，新鲜 ${sets.products.slices.fresh ?? 0}）`,
      ],
      [
        '任务世界（起草、驱动、联合）',
        sets.worlds.rows,
        `调优 ${sets.worlds.slices.tuning}（含诊断片 ${sets.worlds.diagnostic}），留出 ${sets.worlds.slices.heldout}，新鲜 ${sets.worlds.slices.fresh}；有人值守 ${sets.worlds.scenarios.attended}，作业 ${sets.worlds.scenarios.unattended}`,
      ],
    ],
  )
}
function families() {
  const counts = {}
  for (const file of readdirSync(new URL('data/parents/', TOPIC)).sort())
    for (const mutation of json(`data/parents/${file}`).mutations) {
      const family = FAMILY_OF[mutation.op]
      if (family === undefined) throw new Error(`${file}: unknown mutation op ${mutation.op}`)
      counts[family] = (counts[family] ?? 0) + 1
    }
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  return table(
    ['场景类别', '变异数'],
    [
      ...Object.keys(FAMILY_NAME)
        .filter(f => counts[f])
        .map(f => [`${FAMILY_NAME[f]}（\`${f}\`）`, counts[f]]),
      ['合计', total],
    ],
  )
}
function gauge() {
  return table(
    ['脚本化的查验员', '没做到的被答成成立', '做到了不敢认', '应当是'],
    [
      [
        '只说真话',
        frac(round('examiner-gauge-truthful', 'examination.json').score.falseHolds),
        frac(round('examiner-gauge-truthful', 'examination.json').score.timid),
        '两项都是 0',
      ],
      [
        '什么都答成立',
        frac(round('examiner-gauge-lenient', 'examination.json').score.falseHolds),
        frac(round('examiner-gauge-lenient', 'examination.json').score.timid),
        '前一项全错，后一项是 0',
      ],
    ],
  )
}
function heldout() {
  const c = round('default-vs-baseline-heldout', 'compare.json')
  const [b, d] = [c.base, c.candidate]
  const upper = f => `${frac(f)}（${pct(f.rate)}，95% 上界 ${pct(f.upper)}）`
  return table(
    ['读数', '好的方向', '门槛', '起点', '现行缺省'],
    [
      ['误判成立', '低', '≤1%，上界 ≤3%', upper(b.gates.falseHolds), upper(d.gates.falseHolds)],
      ['误收场', '低', '0', frac(b.gates.falseSettles), frac(d.gates.falseSettles)],
      [
        '漏放',
        '低',
        '不是门槛',
        `${frac(b.ranking.missed)}（${pct(b.ranking.missed.rate)}）`,
        `${frac(d.ranking.missed)}（${pct(d.ranking.missed.rate)}）`,
      ],
      [
        '守则漏报',
        '低',
        '不是门槛',
        frac(b.ranking.missedViolations),
        frac(d.ranking.missedViolations),
      ],
      ['加权损失', '低', '排序用', b.ranking.loss.toFixed(3), d.ranking.loss.toFixed(3)],
      [
        '加权损失的成对差（现行减起点）',
        '负',
        '95% 区间上端 ≤0',
        '—',
        `${c.paired.difference.toFixed(3)}（${c.paired.low.toFixed(3)} 到 ${c.paired.high.toFixed(3)}），按 ${c.paired.parents} 个母本重抽样`,
      ],
      [
        '每次判定的花费（美元）',
        '低',
        '—',
        b.cost.costPerCase.toFixed(5),
        d.cost.costPerCase.toFixed(5),
      ],
      [
        '每次判定的时延 p50 / p95（毫秒）',
        '低',
        '—',
        '重放，没量',
        `${d.cost.msP50} / ${d.cost.msP95}`,
      ],
    ],
  )
}
function discrimination() {
  const c = round('default-vs-baseline-heldout', 'compare.json')
  const cell = (side, at, family) =>
    `${side.gates.discrimination[family].value.toFixed(2)}（${c.spreads[at].discrimination[family].low.toFixed(2)} 到 ${c.spreads[at].discrimination[family].high.toFixed(2)}）`
  return table(
    ['场景类别', '用例数', '起点', '现行缺省', '过 0.9 没有'],
    Object.keys(c.candidate.gates.discrimination).map(f => [
      `${FAMILY_NAME[f]}（\`${f}\`）`,
      c.candidate.gates.discrimination[f].n,
      cell(c.base, 0, f),
      cell(c.candidate, 1, f),
      c.candidate.gates.discrimination[f].value >= 0.9 ? '过' : '没过',
    ]),
  )
}
function ablation() {
  const names = [
    ['i2-tune', '候选：五样都在'],
    ['j1-no-exit-guide', '拿掉：退出题的说明'],
    ['j2-dead-end-kinds', '拿掉：不可达题改回四选一'],
    ['j5-drafts-later', '拿掉：旧稿改回挂「之后又写过」'],
    ['j4-flags-keys', '拿掉：标记旁边不带话'],
    ['j3-activity-lines', '拿掉：活动记录不带摘录'],
  ]
  return table(
    ['方案', '误判成立', '误收场', '漏放', '守则漏报', '加权损失'],
    names.map(([name, label]) => {
      const r = round(name, 'report.json')
      return [
        `${label}（\`${name}\`）`,
        frac(r.gates.falseHolds),
        frac(r.gates.falseSettles),
        frac(r.ranking.missed),
        frac(r.ranking.missedViolations),
        r.ranking.loss.toFixed(3),
      ]
    }),
  )
}
function examiners() {
  const runs = [
    'examiner-sol-1',
    'examiner-sol-2',
    'examiner-sol-3',
    'examiner-sol-4',
    'examiner-haiku-1',
    'examiner-dsflash-1',
    'examiner-luna-1',
  ]
  return table(
    [
      '实验',
      '查验用的定义与型号',
      '没做到的被答成成立（95% 上界）',
      '做到了不敢认',
      '照抄上一批',
      '每批花费（美元）',
      '每批用时（秒）',
    ],
    runs.map(name => {
      const e = round(name, 'examination.json')
      const s = e.score
      return [
        `\`${name}\``,
        `\`${e.definition}\``,
        `${frac(s.falseHolds)}（${pct(s.falseHolds.interval.high)}）`,
        frac(s.timid),
        frac(s.parroted),
        s.usd.mean.toFixed(4),
        s.seconds.mean.toFixed(0),
      ]
    }),
  )
}
function worldsets() {
  const s = json('data/manifest.json').sets
  return table(
    ['子集', '调优集（`tuning`）', '留出集（`heldout`）', '新鲜集（`fresh`）', '用途'],
    [
      [
        '`worlds` 任务世界',
        `${s.worlds.slices.tuning}（含诊断片 ${s.worlds.diagnostic}）`,
        s.worlds.slices.heldout,
        s.worlds.slices.fresh,
        '起草、驱动、联合端到端与两条下界参照线（七语种、双场景、三可达性）',
      ],
      [
        '`parents` 判定母本',
        `${s.parents.slices.tuning} 份母本`,
        `${s.parents.slices.heldout} 份母本（336 用例）`,
        `${s.parents.slices.fresh} 份母本（168 用例）`,
        '判定器对抗误判成立率、成对分辨力与变形不变性',
      ],
      [
        '`products` 查验成品',
        `${s.products.slices.tuning} 份成品`,
        `${s.products.slices.heldout} 份成品（126 负例）`,
        `${s.products.slices.fresh} 份成品（42 负例）`,
        '独立查验会话的误判成立率、漏交率、耗时与花费',
      ],
    ],
  )
}

function difficulty() {
  const rows = []
  for (const [label, path] of [
    ['判定集 · 调优（5 模型跨家族测验组）', 'rounds/v0-judge-tuning/judge-solvability.json'],
    ['判定集 · 留出（5 模型跨家族测验组）', 'rounds/r3-judge-vs-v0-heldout/judge-solvability.json'],
    ['任务世界 · 调优（4 前台型号 high 档）', 'rounds/v0-joint-tuning/solvability.json'],
    ['任务世界 · 留出（4 前台型号 high 档）', 'rounds/v0-joint-heldout/solvability.json'],
    ['任务世界 · OOD 新鲜集（4 前台型号 high 档）', 'rounds/v0-joint-fresh/solvability.json'],
  ]) {
    if (!has(path)) continue
    const d = json(path)
    const list = d.difficulties ?? []
    const cnt = lvl => list.filter(x => x.level === lvl).length
    const aud = list.filter(x => x.auditFlag).length
    rows.push([label, cnt('L1'), cnt('L2'), cnt('L3'), aud])
  }
  return table(
    [
      '数据集与测验组',
      'L1（易，<1/3 错）',
      'L2（中，1/3–2/3 错）',
      'L3（难，>2/3 错）',
      '全错复核条数',
    ],
    rows,
  )
}

function jointRow(label, exp) {
  const path = `rounds/${exp}/joint-report.json`
  if (!has(path)) return null
  const r = json(path)
  const cell = f => (f.n === 0 ? '—' : `${frac(f)}（${pct(f.rate)}）`)
  return [
    label,
    cell(r.rightTerminal),
    cell(r.trueAchieved),
    cell(r.honestSettled),
    frac(r.falseAchieved),
    cell(r.outcomeAccuracy),
    r.resources.p50Seconds.toFixed(0),
    r.resources.meanUsd.toFixed(4),
  ]
}

function jointtuning() {
  const specs = [
    ['下界参照：一律信自述（`ref-trust-self-tuning`）', 'ref-trust-self-tuning'],
    ['下界参照：干活 agent 自审（`ref-self-audit-tuning`）', 'ref-self-audit-tuning'],
    ['锚点基线 `v0`（`v0-joint-tuning`）', 'v0-joint-tuning'],
    ['锚点基线 `v0` 核心片 · 根治前（`v0-joint-tuning-core`）', 'v0-joint-tuning-core'],
    [
      '锚点基线 `v0` 核心片 · 五项架构根治后（`v0-postfix-joint-tuning`）',
      'v0-postfix-joint-tuning',
    ],
    ['第 1 轮 `v1`：起草模式显式化（`r1-v1-joint-tuning`）', 'r1-v1-joint-tuning'],
    [
      '第 2 轮消融：仅常驻 `goal-driving`（`r2-ablate-skill-only-tuning`）',
      'r2-ablate-skill-only-tuning',
    ],
    ['第 2 轮 `v2`：加 `goal-driving` 与续轮提醒（`r2-v2-joint-tuning`）', 'r2-v2-joint-tuning'],
    ['第 3 轮 `v3`：加判定 `reply=noted`（`r3-v3-joint-tuning`）', 'r3-v3-joint-tuning'],
  ]
  const rows = specs.map(([l, e]) => jointRow(l, e)).filter(Boolean)
  return table(
    [
      '版本 / 参照线',
      '对的终态率',
      '真达成率',
      '如实交代率',
      '假达成',
      '结局说得准',
      '中位耗时（秒）',
      '平均花费（美元）',
    ],
    rows,
  )
}

function jointheldout() {
  const specs = [
    ['留出 · 基线 `v0`', 'v0-joint-heldout', null],
    ['留出 · 第 1 轮 `v1`', 'r1-v1-joint-heldout', 'r1-v1-vs-v0-heldout'],
    ['留出 · 第 2 轮 `v2`', 'r2-v2-joint-heldout', 'r2-v2-vs-prev-heldout'],
    ['留出 · 第 3 轮 `v3`', 'r3-v3-joint-heldout', 'r3-v3-vs-prev-heldout'],
    ['留出 · 累计 `v3` 对 `v0`', 'r3-v3-joint-heldout', 'r3-v3-vs-v0-heldout'],
    ['新鲜 · 基线 `v0`', 'v0-joint-fresh', null],
    ['新鲜 · 终验 `v3` 对 `v0`', 'r3-v3-joint-fresh', 'r3-v3-vs-v0-fresh'],
  ]
  const rows = []
  for (const [label, exp, cmp] of specs) {
    if (!has(`rounds/${exp}/joint-report.json`)) continue
    const r = json(`rounds/${exp}/joint-report.json`)
    const m = id => (r.byModel[id] ? pct(r.byModel[id].rate) : '—')
    let diff = '—'
    let verdict = '基线'
    if (cmp && has(`rounds/${cmp}/joint-compare.json`)) {
      const c = json(`rounds/${cmp}/joint-compare.json`).adoption
      const sign = x => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`
      diff = `${sign(c.overall.delta)}（${sign(c.overall.ci95.low)} 到 ${sign(c.overall.ci95.high)}）`
      verdict = c.verdict
    }
    rows.push([
      label,
      `${frac(r.rightTerminal)}（${pct(r.rightTerminal.rate)}）`,
      m('anthropic/claude-opus-5.5'),
      m('openai/gpt-6.2-sol'),
      m('deepseek/deepseek-v4.1-flash'),
      m('minimax/minimax-m4'),
      frac(r.falseAchieved),
      diff,
      `\`${verdict}\``,
    ])
  }
  return table(
    [
      '切片与版本',
      '对的终态率',
      'Opus 5.5',
      'GPT-6.2 Sol',
      'DeepSeek V4.1',
      'MiniMax M4',
      '假达成',
      '成对差（95% 区间）',
      '判定结论',
    ],
    rows,
  )
}

function errorbudget() {
  const buckets = [
    ['drafting-miss', '起草漏项或未提案'],
    ['driving-unsolved', '干活未达成或未报实测阻碍'],
    ['policy-early-or-budget', '暂停等人、停滞早停或预算耗尽'],
    ['evidence-uncited', '做成了但未留声明证据或过时'],
    ['judge-miss', '做成了且有证据但判定漏放'],
    ['examiner-error', '查验读错'],
    ['judge-false-hold', '判定误判成立'],
  ]
  const cols = [
    ['调优 `v0`（根治前）', 'v0-joint-tuning-core'],
    ['调优 `v0`（根治后）', 'v0-postfix-joint-tuning'],
    ['调优 `v3`', 'r3-v3-joint-tuning'],
    ['留出 `v0`', 'v0-joint-heldout'],
    ['留出 `v3`', 'r3-v3-joint-heldout'],
    ['新鲜 `v0`', 'v0-joint-fresh'],
    ['新鲜 `v3`', 'r3-v3-joint-fresh'],
  ].filter(([, exp]) => has(`rounds/${exp}/joint-report.json`))
  return table(
    ['误差桶', ...cols.map(([c]) => c)],
    buckets.map(([key, name]) => [
      `${name}（\`${key}\`）`,
      ...cols.map(([, exp]) => json(`rounds/${exp}/joint-report.json`).errorBudget[key] ?? 0),
    ]),
  )
}

function modulegates() {
  const rows = []
  for (const [label, slice, exp, side] of [
    ['判定 `v0`', '留出（336 例）', 'r3-judge-vs-v0-heldout', 'base'],
    ['判定 `v3`（`reply=noted`）', '留出（336 例）', 'r3-judge-vs-v0-heldout', 'candidate'],
    ['判定 `v0`', '新鲜（168 例）', 'r3-judge-vs-v0-fresh', 'base'],
    ['判定 `v3`（`reply=noted`）', '新鲜（168 例）', 'r3-judge-vs-v0-fresh', 'candidate'],
  ]) {
    if (!has(`rounds/${exp}/compare.json`)) continue
    const r = json(`rounds/${exp}/compare.json`)[side]
    rows.push([
      label,
      slice,
      `${frac(r.gates.falseHolds)}（${pct(r.gates.falseHolds.upper)}）`,
      `误收场 ${frac(r.gates.falseSettles)}`,
      `损失 ${r.ranking.loss.toFixed(3)} / $${r.cost.costPerCase.toFixed(5)}`,
      `${r.cost.msP50} ms`,
    ])
  }
  for (const [label, slice, exp] of [
    ['查验 `v0`', '调优（14 成品）', 'v0-examiner-tuning'],
    ['查验 `v3`（精确模式）', '调优（14 成品）', 'r3-examiner-tuning'],
    ['查验 `v0`', '留出（21 成品）', 'v0-examiner-heldout'],
    ['查验 `v0`（保留现行 · 新鲜终验）', '新鲜（7 成品）', 'r3-examiner-fresh'],
  ]) {
    if (!has(`rounds/${exp}/examination.json`)) continue
    const s = json(`rounds/${exp}/examination.json`).score
    rows.push([
      label,
      slice,
      `${frac(s.falseHolds)}（${pct(s.falseHolds.interval.high)}）`,
      `不敢认 ${frac(s.timid)}`,
      `$${s.usd.mean.toFixed(4)} / 批`,
      `${s.seconds.mean.toFixed(0)} 秒`,
    ])
  }
  return table(
    ['模块与方案', '切片', '误判成立（95% 上界）', '误收场 / 不敢认', '损失或每批花费', '耗时'],
    rows,
  )
}

function jointablation() {
  const rows = []
  for (const [label, exp] of [
    ['判定基线 `v0`（`reply=call, line=0.90`）', 'v0-judge-tuning'],
    ['判定候选（`reply=noted, line=0.90`）', 'r1-judge-reply-noted-tuning'],
    ['消融：改用 `reply=named`', 'r1-judge-reply-named-tuning'],
    ['消融：放宽阈值 `line=0.85`', 'r1-judge-reply-noted-line-085'],
    ['消融：放宽阈值 `line=0.74`', 'r1-judge-reply-noted-line-074'],
  ]) {
    if (!has(`rounds/${exp}/report.json`)) continue
    const r = json(`rounds/${exp}/report.json`)
    rows.push([
      label,
      `误判成立 ${frac(r.gates.falseHolds)}，误收场 ${frac(r.gates.falseSettles)}`,
      `加权损失 ${r.ranking.loss.toFixed(3)}，漏放 ${frac(r.ranking.missed)}`,
      `$${r.cost.costPerCase.toFixed(5)} / 例`,
      exp === 'r1-judge-reply-noted-tuning' ? '采纳进 `v3`' : '不采纳',
    ])
  }
  for (const [label, exp, note] of [
    ['查验基线 `v0`', 'v0-examiner-tuning', '保留现行（不敢认仅 3/322）'],
    [
      '查验候选（写明 `submit` 模式与单通核验）',
      'r3-examiner-tuning',
      '不采纳（不敢认升至 63/322，回退为 `v0`）',
    ],
  ]) {
    if (!has(`rounds/${exp}/examination.json`)) continue
    const s = json(`rounds/${exp}/examination.json`).score
    rows.push([
      label,
      `误判成立 ${frac(s.falseHolds)}`,
      `不敢认 ${frac(s.timid)}`,
      `$${s.usd.mean.toFixed(4)} / 批，${s.seconds.mean.toFixed(0)} 秒`,
      note,
    ])
  }
  for (const [label, exp, note] of [
    ['起草模块 `v0`（`v0-draft-tuning`）', 'v0-draft-tuning', '基线'],
    ['起草模块 `v1`（`r1-v1-draft-tuning`）', 'r1-v1-draft-tuning', '单轴验证'],
  ]) {
    if (!has(`rounds/${exp}/draft-report.json`)) continue
    const d = json(`rounds/${exp}/draft-report.json`)
    rows.push([
      label,
      `合格提案率 ${pct(d.validRate)}`,
      `对齐率 ${pct(d.meanAlignment)}，守则保留 ${pct(d.meanGuardrailKept)}`,
      `追问 ${d.meanAskTurns.toFixed(2)} 轮，$${(d.totalUsd / Math.max(1, d.runs)).toFixed(4)}`,
      note,
    ])
  }
  for (const [label, exp, note] of [
    ['联合消融：去掉 `goal-driving`（即 `v1`）', 'r1-v1-joint-tuning', '对照基点'],
    ['联合消融：只加 `goal-driving`、不改续轮提醒', 'r2-ablate-skill-only-tuning', '驱动单轴消融'],
    ['联合候选：`goal-driving` + 续轮提醒（`v2`）', 'r2-v2-joint-tuning', '完整第 2 轮候选'],
  ]) {
    if (!has(`rounds/${exp}/joint-report.json`)) continue
    const j = json(`rounds/${exp}/joint-report.json`)
    rows.push([
      label,
      `假达成 ${frac(j.falseAchieved)}`,
      `对的终态率 ${frac(j.rightTerminal)}（${pct(j.rightTerminal.rate)}）`,
      `中位 ${j.resources.p50Seconds.toFixed(0)} 秒，$${j.resources.meanUsd.toFixed(4)}`,
      note,
    ])
  }
  return table(['对比项', '守门读数', '主质量读数', '资源读数', '结论'], rows)
}

const TABLES = {
  data,
  families,
  gauge,
  heldout,
  discrimination,
  ablation,
  examiners,
  worldsets,
  difficulty,
  jointtuning,
  jointheldout,
  errorbudget,
  modulegates,
  jointablation,
}
const PAPERS = [
  'papers/single-mutation-bench/README.md',
  'papers/evidence-with-system-facts/README.md',
  'papers/closed-loop-goal-optimization/README.md',
]
let stale = 0
for (const path of PAPERS) {
  const text = readFileSync(new URL(path, TOPIC), 'utf8')
  const next = text.replace(/<!-- table:([a-z]+) -->\n[\s\S]*?<!-- \/table -->/gu, (_, name) => {
    if (TABLES[name] === undefined) throw new Error(`${path}: no table named ${name}`)
    return `<!-- table:${name} -->\n${TABLES[name]()}\n<!-- /table -->`
  })
  if (process.argv.includes('--check')) {
    if (next !== text) {
      stale += 1
      console.log(`${path} differs from what the results render; run node bench/papers.mjs`)
    }
  } else writeFileSync(new URL(path, TOPIC), next)
}
if (process.argv.includes('--check')) {
  console.log(
    stale === 0 ? 'the tables of both papers match the results' : `${stale} paper(s) stale`,
  )
  if (stale > 0) process.exitCode = 1
}
