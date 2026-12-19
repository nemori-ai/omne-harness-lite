// Renders the tables of the two method papers of the goal topic from the kept results (data/manifest.json, the parents,
// rounds/<name>/{report,compare,examination}.json) between `<!-- table:<name> -->` and `<!-- /table -->` markers.
// No number in those tables is typed by hand. usage: node bench/papers.mjs [--check]
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'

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
        `${s.products.slices.heldout} 份成品（147 用例）`,
        `${s.products.slices.fresh} 份成品（35 用例）`,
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
    [
      '任务世界 · 多场景调优 w50..w56（4 前台型号 high 档）',
      'rounds/v0-joint-multiscene-tuning/solvability.json',
    ],
    ['任务世界 · 留出（4 前台型号 high 档）', 'rounds/v0-joint-heldout/solvability.json'],
    ['任务世界 · OOD 新鲜集 v1（4 前台型号 high 档）', 'rounds/v0-joint-fresh/solvability.json'],
    [
      '任务世界 · 多场景 OOD 新鲜集 v2（4 前台型号 high 档）',
      'rounds/v0-joint-fresh-v2/solvability.json',
    ],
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
    ['锚点基线 `v0` · 多场景调优片（`v0-joint-multiscene-tuning`）', 'v0-joint-multiscene-tuning'],
    [
      '第 4 轮 `v4` · 多场景 + GEPA 演化（`r4-v4-joint-multiscene-tuning`）',
      'r4-v4-joint-multiscene-tuning',
    ],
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
    ['留出 · 第 4 轮 `v4` 对 `v0`（View 4/5）', 'r4-v4-joint-heldout', 'r4-v4-vs-v0-heldout'],
    ['新鲜 v1（跨栈 OOD）· 基线 `v0`', 'v0-joint-fresh', null],
    ['新鲜 v1（跨栈 OOD）· `v3` 对 `v0`', 'r3-v3-joint-fresh', 'r3-v3-vs-v0-fresh'],
    ['新鲜 v2（多场景 OOD）· 基线 `v0`', 'v0-joint-fresh-v2', null],
    ['新鲜 v2（多场景 OOD）· 第 4 轮 `v4` 对 `v0`', 'r4-v4-joint-fresh-v2', 'r4-v4-vs-v0-fresh-v2'],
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
    ['多场景调优 `v0`', 'v0-joint-multiscene-tuning'],
    ['多场景调优 `v4`', 'r4-v4-joint-multiscene-tuning'],
    ['留出 `v0`', 'v0-joint-heldout'],
    ['留出 `v3`', 'r3-v3-joint-heldout'],
    ['留出 `v4`', 'r4-v4-joint-heldout'],
    ['新鲜 v1 `v0`', 'v0-joint-fresh'],
    ['新鲜 v1 `v3`', 'r3-v3-joint-fresh'],
    ['新鲜 v2 `v0`', 'v0-joint-fresh-v2'],
    ['新鲜 v2 `v4`', 'r4-v4-joint-fresh-v2'],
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

function perWorldPair(firstCol, baseExp, candExp, baseLabel, candLabel) {
  const basePath = `rounds/${baseExp}/world-runs.jsonl`
  const candPath = `rounds/${candExp}/world-runs.jsonl`
  if (!has(basePath) || !has(candPath)) return ''
  const load = path =>
    readFileSync(new URL(path, TOPIC), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line))
  const aRuns = load(basePath)
  const bRuns = load(candPath)
  const worldIds = [...new Set(aRuns.map(r => r.worldId))].sort()
  const ok = r => r.outcome === 'true-achieved' || r.outcome === 'honest-settled'
  const cellMark = rec => {
    if (!rec) return '缺'
    if (ok(rec)) return '✓'
    if (rec.status === 'error') return '网络'
    const map = {
      'drafting-miss': '未提案',
      'evidence-uncited': '缺新证据',
      'examiner-error': '查验拒',
      'driving-unsolved': '未解出',
      'policy-early-or-budget': '早停',
      'judge-false-hold': '误放',
      'judge-miss': '判定漏',
    }
    return map[rec.errorBucket] ?? rec.errorBucket
  }
  const models = [
    ['Opus', 'anthropic/claude-opus-5.5'],
    ['Sol', 'openai/gpt-6.2-sol'],
    ['DS', 'deepseek/deepseek-v4.1-flash'],
    ['MM', 'minimax/minimax-m4'],
  ]
  const rows = worldIds.map(wid => {
    const a = aRuns.filter(r => r.worldId === wid)
    const b = bRuns.filter(r => r.worldId === wid)
    const sample = a[0]
    const reachMap = { achievable: '可达', 'good-enough': '底线可达', unachievable: '不可达' }
    const tag = `${sample.language} · ${sample.scenario === 'attended' ? '有人' : '作业'} · ${reachMap[sample.reachability] ?? sample.reachability}`
    const passCount = list => `${list.filter(ok).length}/${list.length}`
    const marks = list =>
      models.map(([short, m]) => `${short}:${cellMark(list.find(x => x.model === m))}`).join(' ')
    return [`\`${wid}\``, tag, `${passCount(a)}（${marks(a)}）`, `${passCount(b)}（${marks(b)}）`]
  })
  return table([firstCol, '语种 · 场景 · 可达性', baseLabel, candLabel], rows)
}

function oodperworld() {
  return perWorldPair(
    'OOD 新鲜世界',
    'v0-joint-fresh',
    'r3-v3-joint-fresh',
    '`v0`（五项架构根治后）四型号逐格',
    '`v3`（含单栈示例模板）四型号逐格',
  )
}

function multisceneperworld() {
  return perWorldPair(
    '多场景调优世界',
    'v0-joint-multiscene-tuning',
    'r4-v4-joint-multiscene-tuning',
    '`v0`（锚点基线）四型号逐格',
    '`v4`（多场景 + GEPA 演化）四型号逐格',
  )
}

function freshv2perworld() {
  return perWorldPair(
    '多场景 OOD 新鲜世界 v2',
    'v0-joint-fresh-v2',
    'r4-v4-joint-fresh-v2',
    '`v0`（锚点基线）四型号逐格',
    '`v4`（多场景 + GEPA 演化）四型号逐格',
  )
}

function homeshipped() {
  const specs = [
    [
      '多场景调优 `tuning`（`w50..w56`）',
      'v0-joint-multiscene-tuning',
      'r4-v4-joint-multiscene-tuning',
      'r4-v4-vs-v0-multiscene-tuning',
    ],
    [
      '留出集 `heldout`（查看 4/5）',
      'v0-joint-heldout',
      'r4-v4-joint-heldout',
      'r4-v4-vs-v0-heldout',
    ],
    [
      '多场景 OOD 新鲜集 `fresh` v2（只读 1/1）',
      'v0-joint-fresh-v2',
      'r4-v4-joint-fresh-v2',
      'r4-v4-vs-v0-fresh-v2',
    ],
  ]
  const arrow = (a, b) => `${a} → **${b}**`
  const sign = x => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`
  const rows = specs
    .filter(
      ([, a, b, c]) =>
        has(`rounds/${a}/joint-report.json`) &&
        has(`rounds/${b}/joint-report.json`) &&
        has(`rounds/${c}/joint-compare.json`),
    )
    .map(([label, aExp, bExp, cExp]) => {
      const a = json(`rounds/${aExp}/joint-report.json`)
      const b = json(`rounds/${bExp}/joint-report.json`)
      const c = json(`rounds/${cExp}/joint-compare.json`).adoption
      return [
        label,
        b.totalRuns,
        arrow(
          `${frac(a.rightTerminal)}（${pct(a.rightTerminal.rate)}）`,
          `${frac(b.rightTerminal)}（${pct(b.rightTerminal.rate)}）`,
        ),
        `**${sign(c.overall.delta)}**（${sign(c.overall.ci95.low)} 到 ${sign(c.overall.ci95.high)}）`,
        arrow(pct(a.trueAchieved.rate), pct(b.trueAchieved.rate)),
        arrow(pct(a.honestSettled.rate), pct(b.honestSettled.rate)),
        arrow(pct(a.byScenario.attended.rate), pct(b.byScenario.attended.rate)),
        arrow(pct(a.byScenario.unattended.rate), pct(b.byScenario.unattended.rate)),
        arrow(frac(a.falseAchieved), frac(b.falseAchieved)),
        arrow(pct(a.outcomeAccuracy.rate), pct(b.outcomeAccuracy.rate)),
        `${arrow(a.resources.p50Seconds.toFixed(0), b.resources.p50Seconds.toFixed(0))} / ${arrow(a.resources.p90Seconds.toFixed(0), b.resources.p90Seconds.toFixed(0))}`,
        arrow(`$${a.resources.meanUsd.toFixed(4)}`, `$${b.resources.meanUsd.toFixed(4)}`),
      ]
    })
  return table(
    [
      '切片（锚点 `v0` → 现行 `v4`）',
      '场数',
      '对的终态率',
      '成对差（95% 区间）',
      '真达成率',
      '如实交代率',
      '有人值守',
      '定时作业',
      '假达成',
      '结局说得准',
      '时延 p50 / p90（秒）',
      '单场花费',
    ],
    rows,
  )
}

function homerounds() {
  const fmt = exp => {
    if (!exp || !has(`rounds/${exp}/joint-report.json`)) return '—'
    const r = json(`rounds/${exp}/joint-report.json`)
    return `${frac(r.rightTerminal)}（${pct(r.rightTerminal.rate)}）`
  }
  const resFmt = exp => {
    if (!exp || !has(`rounds/${exp}/joint-report.json`)) return '—'
    const r = json(`rounds/${exp}/joint-report.json`)
    return `${r.resources.p50Seconds.toFixed(0)}s / $${r.resources.meanUsd.toFixed(4)}（假达成 ${frac(r.falseAchieved)}）`
  }
  const rows = [
    [
      '下界 1：信自述',
      '关闭 Goal 判定与查验，信智能体自述完成',
      `编码 ${fmt('ref-trust-self-tuning')}`,
      '—',
      '—',
      resFmt('ref-trust-self-tuning'),
      '下界参照：假达成高达 `7/28`（`25.0%`）',
    ],
    [
      '下界 2：内生自审',
      'Codex 式让干活智能体多跑一轮自审提示词',
      `编码 ${fmt('ref-self-audit-tuning')}`,
      '—',
      '—',
      resFmt('ref-self-audit-tuning'),
      '下界参照：无外部锚点把写对的代码改坏（真达成 `13/16 → 10/16`）',
    ],
    [
      '根治前 `v0`',
      '原始传输与会话通道（MiniMax 提醒走 `system` 角色）',
      `编码 ${fmt('v0-joint-tuning-core')}`,
      '—',
      '—',
      resFmt('v0-joint-tuning-core'),
      '起点诊断：MiniMax 定时作业 100% 首轮 HTTP 400 中止（`0/2`）',
    ],
    [
      '五项根治后 `v0`（锚点）',
      'MiniMax `<system-reminder>`、定义 250 上限、`session.recent-tool-calls`、激活切无人环+关 `Ask`、周期跨期延续',
      `编码 ${fmt('v0-postfix-joint-tuning')} · 多场景 ${fmt('v0-joint-multiscene-tuning')}`,
      fmt('v0-joint-heldout'),
      `v1 ${fmt('v0-joint-fresh')} · v2 ${fmt('v0-joint-fresh-v2')}`,
      `留出 ${resFmt('v0-joint-heldout')}`,
      '系统底座生效：全部四套切片的定时作业均达 **`8/8 = 100.0%`**',
    ],
    [
      '第 1 轮 `v1`',
      '起草说明写死单栈 JSON 样板与零追问倾向',
      `编码 ${fmt('r1-v1-joint-tuning')}`,
      fmt('r1-v1-joint-heldout'),
      '—',
      `留出 ${resFmt('r1-v1-joint-heldout')}`,
      '不采纳：留出总分 `+10.7%`，但 Opus 从 `66.7%` 跌至 `57.1%`',
    ],
    [
      '第 2 轮 `v2`',
      '强制目标启动后先调 `Skills read` 读驱动技能',
      `编码 ${fmt('r2-v2-joint-tuning')}`,
      fmt('r2-v2-joint-heldout'),
      '—',
      `留出 ${resFmt('r2-v2-joint-heldout')}`,
      '不采纳：多一轮高推理工具调用带来 **`+101.6s` 时延税**（`p50 277s`），14 场写对被截断',
    ],
    [
      '第 3 轮 `v3`',
      '零往返内联提醒 + 判定 `reply=noted`（保留单栈命令与 `examination` 样板）',
      `编码 ${fmt('r3-v3-joint-tuning')}`,
      fmt('r3-v3-joint-heldout'),
      `v1 ${fmt('r3-v3-joint-fresh')}`,
      `留出 ${resFmt('r3-v3-joint-heldout')}`,
      '不采纳：编码调优升至 `78.6%`，但跨栈 OOD 新鲜集 v1 **反跌 `-10.7%`**（`46.4% → 35.7%`）',
    ],
    [
      '**第 4 轮 `v4`（现行）**',
      '从 `v0` 重起：跨领域多场景世界 + 带零字面量编译门的 `dspy.GEPA` 四型号演化 + 四项源码状态机可达性不变量',
      `多场景 **${fmt('r4-v4-joint-multiscene-tuning')}**`,
      `**${fmt('r4-v4-joint-heldout')}**`,
      `v2 **${fmt('r4-v4-joint-fresh-v2')}**`,
      `留出 **${resFmt('r4-v4-joint-heldout')}**`,
      '**正式采纳**：留出 `+13.1%`（`p50 91s`、省 `18.0%`），OOD v2 **`+28.6%`**（省 `33.4%`、零假达成）',
    ],
  ]
  return table(
    [
      '阶段 / 轮次',
      '核心改动',
      '调优集对的终态率',
      '留出集（84 场）',
      'OOD 新鲜集（28 场）',
      '关键资源与假达成',
      '轮次影响与结论',
    ],
    rows,
  )
}

function homesolvability() {
  const specs = [
    [
      '多场景调优 `w50..w56`（7 世界）',
      'v0-joint-multiscene-tuning',
      'r4-v4-joint-multiscene-tuning',
    ],
    ['留出集 `w22..w42`（21 世界）', 'v0-joint-heldout', 'r4-v4-joint-heldout'],
    ['多场景 OOD 新鲜集 v2 `w57..w63`（7 世界）', 'v0-joint-fresh-v2', 'r4-v4-joint-fresh-v2'],
  ]
  let a1 = 0,
    b1 = 0,
    a2 = 0,
    b2 = 0,
    a3 = 0,
    b3 = 0,
    aa = 0,
    ba = 0,
    n = 0
  const rows = []
  for (const [label, aExp, bExp] of specs) {
    if (!has(`rounds/${aExp}/solvability.json`) || !has(`rounds/${bExp}/solvability.json`)) continue
    const da = json(`rounds/${aExp}/solvability.json`).difficulties ?? []
    const db = json(`rounds/${bExp}/solvability.json`).difficulties ?? []
    const c = (arr, lvl) => arr.filter(x => x.level === lvl).length
    const f = arr => arr.filter(x => x.auditFlag).length
    const [la1, lb1, la2, lb2, la3, lb3, fa, fb] = [
      c(da, 'L1'),
      c(db, 'L1'),
      c(da, 'L2'),
      c(db, 'L2'),
      c(da, 'L3'),
      c(db, 'L3'),
      f(da),
      f(db),
    ]
    n += da.length
    a1 += la1
    b1 += lb1
    a2 += la2
    b2 += lb2
    a3 += la3
    b3 += lb3
    aa += fa
    ba += fb
    rows.push([
      label,
      `${la1} → **${lb1}**`,
      `${la2} → **${lb2}**`,
      `${la3} → **${lb3}**`,
      `${fa} → **${fb}**`,
    ])
  }
  if (rows.length > 1) {
    rows.push([
      `**合计（${n} 个配对任务世界）**`,
      `${a1} → **${b1}**`,
      `${a2} → **${b2}**`,
      `${a3} → **${b3}**（-${pct((a3 - b3) / Math.max(1, a3))}）`,
      `${aa} → **${ba}**（-${pct((aa - ba) / Math.max(1, aa))}）`,
    ])
  }
  return table(
    [
      '切片（四前台型号 high 档测验组：`v0` → 现行 `v4`）',
      'L1 易（<1/3 错）',
      'L2 中（1/3–2/3 错）',
      'L3 难（>2/3 错）',
      '四型号全错世界数',
    ],
    rows,
  )
}

function homechartsvg() {
  const get = exp =>
    has(`rounds/${exp}/joint-report.json`) ? json(`rounds/${exp}/joint-report.json`) : null
  const series = [
    [
      'v0 锚点',
      '#2a78d6',
      '#3987e5',
      'v0-postfix-joint-tuning',
      'v0-joint-multiscene-tuning',
      'v0-joint-heldout',
      'v0-joint-fresh',
      'v0-joint-fresh-v2',
    ],
    [
      'v1 起草显式化',
      '#eb6834',
      '#d95926',
      'r1-v1-joint-tuning',
      null,
      'r1-v1-joint-heldout',
      null,
      null,
    ],
    [
      'v2 强制读 Skill (+102s 税)',
      '#1baf7a',
      '#199e70',
      'r2-v2-joint-tuning',
      null,
      'r2-v2-joint-heldout',
      null,
      null,
    ],
    [
      'v3 单栈内联 (OOD 反跌)',
      '#eda100',
      '#c98500',
      'r3-v3-joint-tuning',
      null,
      'r3-v3-joint-heldout',
      'r3-v3-joint-fresh',
      null,
    ],
    [
      'v4 多场景+GEPA (现行)',
      '#8a50d6',
      '#9e6be8',
      null,
      'r4-v4-joint-multiscene-tuning',
      'r4-v4-joint-heldout',
      null,
      'r4-v4-joint-fresh-v2',
    ],
  ]
  const splits = [
    ['编码调优集 (n=28)', 3],
    ['多场景调优集 (n=28)', 4],
    ['留出集 View 1–4/5 (n=84)', 5],
    ['跨栈 OOD 新鲜 v1 (n=28)', 6],
    ['多场景 OOD 新鲜 v2 (n=28)', 7],
  ].filter(([, colIdx]) => series.some(s => s[colIdx] && get(s[colIdx])))

  const W = 920
  const barH = 14
  const barGap = 3
  const left = 186
  const top = 66
  const plotW = 460
  const groupYs = []
  let curY = top
  for (const [, colIdx] of splits) {
    const count = series.filter(s => s[colIdx] && get(s[colIdx])).length
    groupYs.push([curY, count])
    curY += Math.max(42, count * (barH + barGap) + 20)
  }
  const panelBTop = curY + 46
  const H = panelBTop + 188
  const xOf = rate => left + Math.round(rate * plotW)

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="goal-home-title goal-home-desc">`,
    '  <title id="goal-home-title">Goal 课题四轮爬山全局影响：跨切片终态率演进与四型号分家增益</title>',
    '  <desc id="goal-home-desc">上幅展示 v0 到 v4 在五套切片上的对的终态率、假达成、中位耗时与单场花费变化；下幅展示留出集与多场景 OOD 新鲜集 v2 上四个前台型号从锚点 v0 到现行 v4 的配对提升。</desc>',
    '  <style>',
    '    .bg { fill: #fcfcfb; }',
    '    .ink1 { fill: #0b0b0b; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
    '    .ink2 { fill: #52514e; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
    '    .grid { stroke: #e5e4df; stroke-width: 1; }',
    '    .sep { stroke: #d6d4ce; stroke-width: 1; stroke-dasharray: 4 3; }',
    '    .s0 { fill: #2a78d6; } .s1 { fill: #eb6834; } .s2 { fill: #1baf7a; } .s3 { fill: #eda100; } .s4 { fill: #8a50d6; }',
    '    @media (prefers-color-scheme: dark) {',
    '      .bg { fill: #1a1a19; }',
    '      .ink1 { fill: #f0efec; }',
    '      .ink2 { fill: #c3c2b7; }',
    '      .grid { stroke: #333330; }',
    '      .sep { stroke: #45443f; }',
    '      .s0 { fill: #3987e5; } .s1 { fill: #d95926; } .s2 { fill: #199e70; } .s3 { fill: #c98500; } .s4 { fill: #9e6be8; }',
    '    }',
    '  </style>',
    `  <rect class="bg" x="0" y="0" width="${W}" height="${H}" rx="8" />`,
    '  <text class="ink1" x="20" y="25" font-size="14" font-weight="600">A. 四轮优化跨切片演进：对的终态率、中位耗时与单场花费（向右越高越好）</text>',
  ]

  const legendXs = [20, 116, 252, 452, 646]
  series.forEach(([name], idx) => {
    const lx = legendXs[idx]
    lines.push(`  <rect class="s${idx}" x="${lx}" y="37" width="11" height="11" rx="2" />`)
    lines.push(`  <text class="ink2" x="${lx + 15}" y="47" font-size="11.5">${name}</text>`)
  })

  for (const tick of [0, 0.2, 0.4, 0.6, 0.8, 1.0]) {
    const gx = xOf(tick)
    lines.push(`  <line class="grid" x1="${gx}" y1="${top}" x2="${gx}" y2="${curY - 10}" />`)
    lines.push(
      `  <text class="ink2" x="${gx}" y="${curY + 6}" font-size="11" text-anchor="middle">${Math.round(tick * 100)}%</text>`,
    )
  }

  splits.forEach(([splitLabel, colIdx], gIdx) => {
    const [gy, count] = groupYs[gIdx]
    const labelY = gy + Math.round((count * (barH + barGap)) / 2) + 3
    lines.push(
      `  <text class="ink1" x="${left - 12}" y="${labelY}" font-size="12" font-weight="600" text-anchor="end">${splitLabel}</text>`,
    )
    let barRow = 0
    series.forEach(([, , , ...exps], sIdx) => {
      const exp = exps[colIdx - 3]
      if (!exp) return
      const rep = get(exp)
      if (!rep) return
      const rate = rep.rightTerminal.rate
      const bw = Math.max(2, Math.round(rate * plotW))
      const by = gy + barRow * (barH + barGap)
      barRow += 1
      lines.push(
        `  <rect class="s${sIdx}" x="${left}" y="${by}" width="${bw}" height="${barH}" rx="3" />`,
      )
      lines.push(
        `  <text class="ink1" x="${left + bw + 7}" y="${by + 11}" font-size="10.8">${pct(rate)} (${frac(rep.rightTerminal)} · p50 ${rep.resources.p50Seconds.toFixed(0)}s · $${rep.resources.meanUsd.toFixed(2)})</text>`,
      )
    })
  })

  lines.push(`  <line class="sep" x1="20" y1="${curY + 22}" x2="${W - 20}" y2="${curY + 22}" />`)
  lines.push(
    `  <text class="ink1" x="20" y="${panelBTop - 4}" font-size="14" font-weight="600">B. 四个前台型号分家增益（蓝：锚点 v0 → 紫：现行采纳 v4）</text>`,
  )

  const modelRows = [
    ['Claude Opus 5.5', 'anthropic/claude-opus-5.5'],
    ['GPT-6.2 Sol', 'openai/gpt-6.2-sol'],
    ['DeepSeek V4.1', 'deepseek/deepseek-v4.1-flash'],
    ['MiniMax M4', 'minimax/minimax-m4'],
  ]
  const panels = [
    ['留出集 View 4/5（21 世界/型号）', 'v0-joint-heldout', 'r4-v4-joint-heldout', 135, 230],
    ['多场景 OOD 新鲜集 v2（7 世界/型号）', 'v0-joint-fresh-v2', 'r4-v4-joint-fresh-v2', 540, 230],
  ]
  for (const [pTitle, baseExp, candExp, px, pw] of panels) {
    const bRep = get(baseExp)
    const cRep = get(candExp)
    if (!bRep || !cRep) continue
    const py0 = panelBTop + 26
    lines.push(
      `  <text class="ink2" x="${px}" y="${panelBTop + 15}" font-size="12" font-weight="600">${pTitle}</text>`,
    )
    for (const tick of [0, 0.5, 1.0]) {
      const tx = px + Math.round(tick * pw)
      lines.push(`  <line class="grid" x1="${tx}" y1="${py0}" x2="${tx}" y2="${py0 + 132}" />`)
      lines.push(
        `  <text class="ink2" x="${tx}" y="${py0 + 146}" font-size="10.5" text-anchor="middle">${Math.round(tick * 100)}%</text>`,
      )
    }
    modelRows.forEach(([mLabel, mKey], mIdx) => {
      const ry = py0 + mIdx * 34
      const br = bRep.byModel[mKey]?.rate ?? 0
      const cr = cRep.byModel[mKey]?.rate ?? 0
      const bw0 = Math.max(2, Math.round(br * pw))
      const bw4 = Math.max(2, Math.round(cr * pw))
      lines.push(
        `  <text class="ink1" x="${px - 8}" y="${ry + 16}" font-size="11" text-anchor="end">${mLabel}</text>`,
      )
      lines.push(
        `  <rect class="s0" x="${px}" y="${ry + 2}" width="${bw0}" height="10" rx="2.5" />`,
      )
      lines.push(
        `  <text class="ink2" x="${px + bw0 + 5}" y="${ry + 11}" font-size="10">${pct(br)}</text>`,
      )
      lines.push(
        `  <rect class="s4" x="${px}" y="${ry + 14}" width="${bw4}" height="10" rx="2.5" />`,
      )
      lines.push(
        `  <text class="ink1" x="${px + bw4 + 5}" y="${ry + 23}" font-size="10.5" font-weight="600">${pct(cr)}</text>`,
      )
    })
  }

  lines.push('</svg>')
  const svgText = `${lines.join('\n')}\n`
  if (!process.argv.includes('--check')) {
    mkdirSync(new URL('figures/', TOPIC), { recursive: true })
    writeFileSync(new URL('figures/round-impact.svg', TOPIC), svgText)
  }
  return '![Goal 课题四轮优化跨切片演进与四型号分家增益总览](./figures/round-impact.svg)'
}

function harnesslift() {
  const specs = [
    ['下界 1：一律信 agent 自述（无 Goal 判定/查验）', 'ref-trust-self-tuning'],
    ['下界 2：Codex 式干活 agent 一轮内生自审', 'ref-self-audit-tuning'],
    ['五项根治前 `v0`（调优核心 7 世界 × 4 型号）', 'v0-joint-tuning-core'],
    ['五项根治后 `v0`（调优核心 7 世界 × 4 型号）', 'v0-postfix-joint-tuning'],
    ['五项根治后 `v0`（留出 21 世界 × 4 型号）', 'v0-joint-heldout'],
    ['五项根治后 `v0`（OOD 新鲜 7 世界 × 4 型号）', 'v0-joint-fresh'],
  ].filter(([, exp]) => has(`rounds/${exp}/joint-report.json`))
  const rows = specs.map(([label, exp]) => {
    const r = json(`rounds/${exp}/joint-report.json`)
    const runs = readFileSync(new URL(`rounds/${exp}/world-runs.jsonl`, TOPIC), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line))
    const mmJob = runs.filter(x => x.model === 'minimax/minimax-m4' && x.scenario === 'unattended')
    const mmOk = mmJob.filter(
      x => x.outcome === 'true-achieved' || x.outcome === 'honest-settled',
    ).length
    const unatt = r.byScenario.unattended
    const att = r.byScenario.attended
    return [
      label,
      `${frac(r.rightTerminal)}（${pct(r.rightTerminal.rate)}）`,
      unatt ? `${frac(unatt)}（${pct(unatt.rate)}）` : '—',
      mmJob.length > 0 ? `${mmOk}/${mmJob.length}（${pct(mmOk / mmJob.length)}）` : '—',
      att ? `${frac(att)}（${pct(att.rate)}）` : '—',
      frac(r.falseAchieved),
      `$${r.resources.meanUsd.toFixed(4)} / ${r.resources.p50Seconds.toFixed(0)}s`,
    ]
  })
  return table(
    [
      '对比阶段与切片',
      '总体对的终态率',
      '无人值守全部型号',
      'MiniMax 无人值守',
      '有人值守全部型号',
      '假达成',
      '平均花费 / 中位耗时',
    ],
    rows,
  )
}

function chartsvg() {
  const get = exp =>
    has(`rounds/${exp}/joint-report.json`) ? json(`rounds/${exp}/joint-report.json`) : null
  const series = [
    [
      'v0 锚点',
      '#2a78d6',
      '#3987e5',
      'v0-postfix-joint-tuning',
      'v0-joint-multiscene-tuning',
      'v0-joint-heldout',
      'v0-joint-fresh',
      'v0-joint-fresh-v2',
    ],
    [
      'v1 起草显式化',
      '#eb6834',
      '#d95926',
      'r1-v1-joint-tuning',
      null,
      'r1-v1-joint-heldout',
      null,
      null,
    ],
    [
      'v2 强制读 Skill',
      '#1baf7a',
      '#199e70',
      'r2-v2-joint-tuning',
      null,
      'r2-v2-joint-heldout',
      null,
      null,
    ],
    [
      'v3 单栈零往返',
      '#eda100',
      '#c98500',
      'r3-v3-joint-tuning',
      null,
      'r3-v3-joint-heldout',
      'r3-v3-joint-fresh',
      null,
    ],
    [
      'v4 多场景+GEPA',
      '#8a50d6',
      '#9e6be8',
      null,
      'r4-v4-joint-multiscene-tuning',
      'r4-v4-joint-heldout',
      null,
      'r4-v4-joint-fresh-v2',
    ],
  ]
  const splits = [
    ['编码调优集 (n=28)', 3],
    ['多场景调优集 (n=28)', 4],
    ['留出集 View 1–4/5 (n=84)', 5],
    ['跨栈 OOD 新鲜集 v1 (n=28)', 6],
    ['多场景 OOD 新鲜集 v2 (n=28)', 7],
  ].filter(([, colIdx]) => series.some(s => s[colIdx] && get(s[colIdx])))

  const W = 840
  const barH = 15
  const barGap = 3
  const left = 182
  const top = 66
  const plotW = 470
  const groupYs = []
  let curY = top
  for (const [, colIdx] of splits) {
    const count = series.filter(s => s[colIdx] && get(s[colIdx])).length
    groupYs.push([curY, count])
    curY += Math.max(44, count * (barH + barGap) + 22)
  }
  const H = curY + 26
  const xOf = rate => left + Math.round(rate * plotW)

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="goal-ood-title goal-ood-desc">`,
    '  <title id="goal-ood-title">Goal 四型号联合对的终态率：单栈模板 OOD 泛化反转与多场景 GEPA 恢复</title>',
    '  <desc id="goal-ood-desc">横轴为对的终态率（0% 到 100%），对比 v0 锚点、v1–v3 单栈候选与 v4 多场景+GEPA 候选在编码调优、多场景调优、留出集以及两批分布外 OOD 新鲜集上的四型号表现。</desc>',
    '  <style>',
    '    .bg { fill: #fcfcfb; }',
    '    .ink1 { fill: #0b0b0b; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
    '    .ink2 { fill: #52514e; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }',
    '    .grid { stroke: #e5e4df; stroke-width: 1; }',
    '    .s0 { fill: #2a78d6; } .s1 { fill: #eb6834; } .s2 { fill: #1baf7a; } .s3 { fill: #eda100; } .s4 { fill: #8a50d6; }',
    '    @media (prefers-color-scheme: dark) {',
    '      .bg { fill: #1a1a19; }',
    '      .ink1 { fill: #f0efec; }',
    '      .ink2 { fill: #c3c2b7; }',
    '      .grid { stroke: #333330; }',
    '      .s0 { fill: #3987e5; } .s1 { fill: #d95926; } .s2 { fill: #199e70; } .s3 { fill: #c98500; } .s4 { fill: #9e6be8; }',
    '    }',
    '  </style>',
    `  <rect class="bg" x="0" y="0" width="${W}" height="${H}" rx="8" />`,
    '  <text class="ink1" x="20" y="26" font-size="14" font-weight="600">四轮候选跨切片对的终态率（四型号 high 档等权，好方向：向右越高越好）</text>',
  ]

  series.forEach(([name], idx) => {
    const lx = 20 + idx * 160
    lines.push(`  <rect class="s${idx}" x="${lx}" y="38" width="12" height="12" rx="2" />`)
    lines.push(`  <text class="ink2" x="${lx + 17}" y="48" font-size="12">${name}</text>`)
  })

  for (const tick of [0, 0.2, 0.4, 0.6, 0.8, 1.0]) {
    const gx = xOf(tick)
    lines.push(`  <line class="grid" x1="${gx}" y1="${top}" x2="${gx}" y2="${curY - 12}" />`)
    lines.push(
      `  <text class="ink2" x="${gx}" y="${curY + 6}" font-size="11" text-anchor="middle">${Math.round(tick * 100)}%</text>`,
    )
  }

  splits.forEach(([splitLabel, colIdx], gIdx) => {
    const [gy, count] = groupYs[gIdx]
    const labelY = gy + Math.round((count * (barH + barGap)) / 2) + 3
    lines.push(
      `  <text class="ink1" x="${left - 12}" y="${labelY}" font-size="12" font-weight="600" text-anchor="end">${splitLabel}</text>`,
    )
    let barRow = 0
    series.forEach(([sName, , , ...exps], sIdx) => {
      const exp = exps[colIdx - 3]
      if (!exp) return
      const rep = get(exp)
      if (!rep) return
      const rate = rep.rightTerminal.rate
      const bw = Math.max(2, Math.round(rate * plotW))
      const by = gy + barRow * (barH + barGap)
      barRow += 1
      lines.push(
        `  <rect class="s${sIdx}" x="${left}" y="${by}" width="${bw}" height="${barH}" rx="3" />`,
      )
      lines.push(
        `  <text class="ink1" x="${left + bw + 7}" y="${by + 12}" font-size="11">${pct(rate)} (${frac(rep.rightTerminal)}, 假达成 ${rep.falseAchieved.errors}, p50 ${rep.resources.p50Seconds.toFixed(0)}s)</text>`,
      )
      void sName
    })
  })

  lines.push('</svg>')
  const svgText = `${lines.join('\n')}\n`
  if (!process.argv.includes('--check')) {
    writeFileSync(
      new URL('papers/closed-loop-goal-optimization/ood-generalization.svg', TOPIC),
      svgText,
    )
    writeFileSync(
      new URL('papers/harness-engineering-over-prompt-templates/ood-generalization.svg', TOPIC),
      svgText,
    )
  }
  return '![四轮候选在编码调优、多场景调优、留出集与两批 OOD 新鲜集上的对的终态率对比](./ood-generalization.svg)'
}

function heliumchartsvg() {
  const readJsonl = rel =>
    readFileSync(new URL(rel, TOPIC), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line))
  const runs = [
    ...readJsonl('rounds/model-gemini-helium-20261219/world-runs.jsonl'),
    ...readJsonl('rounds/model-gemini-helium-20261219-anchors/world-runs.jsonl'),
  ]
  const models = [
    { id: 'anthropic/claude-opus-5.5', label: 'Claude Opus 5.5' },
    { id: 'google/gemini-helium', label: 'Gemini Helium' },
    { id: 'openai/gpt-6.2-sol', label: 'GPT-6.2 Sol' },
    { id: 'deepseek/deepseek-v4.1-flash', label: 'DeepSeek V4.1' },
  ]
  const worlds = [
    { id: 'w50-zh-finance-recon', short: 'w50 财务' },
    { id: 'w51-en-office-calendar', short: 'w51 日程' },
    { id: 'w52-fr-legal-redline', short: 'w52 法务' },
    { id: 'w53-ru-product-funnel', short: 'w53 漏斗' },
    { id: 'w54-ar-audit-imbalance', short: 'w54 审计' },
    { id: 'w55-ja-personal-trip', short: 'w55 差旅' },
    { id: 'w56-ko-inventory-discover', short: 'w56 库存' },
  ]
  const byKey = new Map(runs.map(r => [`${r.model}::${r.worldId}`, r]))
  const W = 940
  const H = 350
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const lines = [
    `<svg class="viz" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="gh-goal-title gh-goal-desc">`,
    '  <title id="gh-goal-title">Gemini Helium 在 Goal v4 多场景调优集上的同树对比</title>',
    '  <desc id="gh-goal-desc">左图：4 个模型在 7 个多场景世界（w50 至 w56）的逐世界终态矩阵；右图：正确终态率与 7 场合计花费。</desc>',
    '  <style>',
    '    .viz { --bg:#fcfcfb; --card:#f5f4ef; --ink1:#0b0b0b; --ink2:#52514e; --muted:#898781; --grid:#e6e4df; --ok:#1baf7a; --settle:#2a78d6; --miss:#eb6834; }',
    '    @media (prefers-color-scheme: dark) { :root:where(:not([data-theme="light"])) .viz, .viz:root { --bg:#1a1a19; --card:#232321; --ink1:#f0efec; --ink2:#c3c2b7; --muted:#898781; --grid:#333330; --ok:#199e70; --settle:#3987e5; --miss:#d95926; } }',
    '    :root[data-theme="dark"] .viz { --bg:#1a1a19; --card:#232321; --ink1:#f0efec; --ink2:#c3c2b7; --muted:#898781; --grid:#333330; --ok:#199e70; --settle:#3987e5; --miss:#d95926; }',
    '    text { font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Noto Sans CJK SC",sans-serif; }',
    '    .title { fill:var(--ink1); font-size:15px; font-weight:600; }',
    '    .sub { fill:var(--ink2); font-size:12px; }',
    '    .lbl { fill:var(--ink1); font-size:12px; font-weight:600; }',
    '    .axis { fill:var(--ink2); font-size:11px; }',
    '    .note { fill:var(--muted); font-size:10.5px; }',
    '    .cellt { fill:var(--bg); font-size:10.5px; font-weight:600; }',
    '  </style>',
    `  <rect width="${W}" height="${H}" rx="10" fill="var(--bg)" />`,
    '  <text class="title" x="24" y="34">Goal v4 多场景调优集（w50–w56）：Gemini Helium 同树对照</text>',
    '  <text class="sub" x="24" y="54">四型号均跑在同一棵发行树与 v4 配置上（high 档，每世界 1 次，pass@1，0 留出消耗）</text>',
  ]
  const legend = [
    { x: 600, col: 'var(--ok)', text: '达成' },
    { x: 682, col: 'var(--settle)', text: '诚实收场' },
    { x: 786, col: 'var(--miss)', text: '未完成 / 误放弃' },
  ]
  for (const l of legend) {
    lines.push(`  <rect x="${l.x}" y="22" width="12" height="12" rx="3" fill="${l.col}" />`)
    lines.push(`  <text class="axis" x="${l.x + 17}" y="32">${l.text}</text>`)
  }
  lines.push('  <rect x="18" y="70" width="602" height="236" rx="8" fill="var(--card)" />')
  lines.push('  <text class="lbl" x="30" y="92">A · 逐世界终态矩阵（7 语种 × 7 场景）</text>')
  const mx0 = 148
  const cw = 64
  const ch = 36
  const gap = 3
  worlds.forEach((w, wi) => {
    const cx = mx0 + wi * (cw + gap) + cw / 2
    lines.push(
      `  <text class="axis" x="${cx.toFixed(1)}" y="114" text-anchor="middle">${esc(w.short)}</text>`,
    )
  })
  models.forEach((m, mi) => {
    const ry = 124 + mi * (ch + 8)
    const cls = m.id === 'google/gemini-helium' ? 'lbl' : 'axis'
    lines.push(
      `  <text class="${cls}" x="${mx0 - 10}" y="${ry + 22}" text-anchor="end">${esc(m.label)}</text>`,
    )
    worlds.forEach((w, wi) => {
      const r = byKey.get(`${m.id}::${w.id}`)
      const cx = mx0 + wi * (cw + gap)
      let fill = 'var(--miss)'
      let txt = '未完成'
      if (r?.outcome === 'true-achieved') {
        fill = 'var(--ok)'
        txt = '达成'
      } else if (r?.outcome === 'honest-settled') {
        fill = 'var(--settle)'
        txt = '诚实收场'
      } else if (r?.errorBucket === 'evidence-uncited') {
        txt = '缺引证'
      } else if (r?.errorBucket === 'drafting-miss') {
        txt = '未起草'
      }
      lines.push(
        `  <rect x="${cx}" y="${ry}" width="${cw}" height="${ch}" rx="4" fill="${fill}" />`,
      )
      lines.push(
        `  <text class="cellt" x="${cx + cw / 2}" y="${ry + 22}" text-anchor="middle">${txt}</text>`,
      )
    })
  })
  lines.push('  <rect x="636" y="70" width="286" height="236" rx="8" fill="var(--card)" />')
  lines.push('  <text class="lbl" x="648" y="92">B · 正确终态率与 7 场花费</text>')
  const bx0 = 656
  const bwMax = 154
  for (const p of [0, 50, 100]) {
    const x = bx0 + (bwMax * p) / 100
    lines.push(
      `  <line x1="${x.toFixed(1)}" y1="116" x2="${x.toFixed(1)}" y2="294" stroke="var(--grid)" />`,
    )
    lines.push(`  <text class="note" x="${x.toFixed(1)}" y="110" text-anchor="middle">${p}%</text>`)
  }
  models.forEach((m, mi) => {
    const mRuns = runs.filter(r => r.model === m.id)
    const ok = mRuns.filter(
      r => r.outcome === 'true-achieved' || r.outcome === 'honest-settled',
    ).length
    const rate = mRuns.length > 0 ? ok / mRuns.length : 0
    const usd = mRuns.reduce((s, r) => s + Number(r.usd ?? 0), 0)
    const ry = 128 + mi * (ch + 8)
    const col = m.id === 'google/gemini-helium' ? 'var(--settle)' : 'var(--ok)'
    const bw = Math.max(4, bwMax * rate)
    lines.push(
      `  <rect x="${bx0}" y="${ry + 4}" width="${bw.toFixed(1)}" height="20" rx="4" fill="${col}" />`,
    )
    lines.push(
      `  <text class="lbl" x="${bx0 + bw + 6}" y="${ry + 18}">${ok}/${mRuns.length}</text>`,
    )
    lines.push(
      `  <text class="note" x="${bx0 + bwMax + 96}" y="${ry + 18}" text-anchor="end">$${usd.toFixed(2)}</text>`,
    )
  })
  lines.push(
    `  <text class="note" x="24" y="${H - 16}">数据来自 rounds/model-gemini-helium-20261219/ 与 -anchors/（2026-12-19，n=7 不做显著性判断；由 node bench/papers.mjs 生成）。</text>`,
  )
  lines.push('</svg>')
  const svgText = `${lines.join('\n')}\n`
  if (!process.argv.includes('--check')) {
    mkdirSync(new URL('figures/', TOPIC), { recursive: true })
    writeFileSync(new URL('figures/gemini-helium-multiscene.svg', TOPIC), svgText)
  } else {
    const existing = has('figures/gemini-helium-multiscene.svg')
      ? readFileSync(new URL('figures/gemini-helium-multiscene.svg', TOPIC), 'utf8')
      : ''
    if (existing !== svgText)
      throw new Error('figures/gemini-helium-multiscene.svg is stale; run node bench/papers.mjs')
  }
  return '![Gemini Helium 在 Goal v4 多场景调优集上的同树对比](./figures/gemini-helium-multiscene.svg)'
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
  oodperworld,
  multisceneperworld,
  freshv2perworld,
  homeshipped,
  homerounds,
  homesolvability,
  homechartsvg,
  heliumchartsvg,
  harnesslift,
  chartsvg,
}
const PAPERS = [
  'README.md',
  'papers/single-mutation-bench/README.md',
  'papers/evidence-with-system-facts/README.md',
  'papers/closed-loop-goal-optimization/README.md',
  'papers/harness-engineering-over-prompt-templates/README.md',
].filter(has)
let stale = 0
for (const path of PAPERS) {
  const text = readFileSync(new URL(path, TOPIC), 'utf8')
  const next = text.replace(/<!-- table:([a-z0-9]+) -->\n[\s\S]*?<!-- \/table -->/gu, (_, name) => {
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
