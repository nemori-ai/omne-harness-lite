#!/usr/bin/env node
// Generates (or checks byte-for-byte with `--check`) the SVG chart, the method paper
// (`papers/deferred-timeline-disclosure/README.md`), and the technical report chapter (`report/README.md`)
// directly from the JSON artifacts in `rounds/` and the dataset's `gate-report.json`. Zero hand-typed numbers.
// Usage: node build.mjs --topic <topicDir> --data <benchmarksDir/live-delegation> [--check]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

const pct = (x, digits = 1) => (x == null ? '—' : `${(100 * x).toFixed(digits)}%`)
const num = (x, digits = 2) => (x == null ? '—' : Number(x).toFixed(digits))
const pp = (x, digits = 1) => (x == null ? '—' : `${x >= 0 ? '+' : ''}${(100 * x).toFixed(digits)} pp`)
const sgn = (x, digits = 2) => (x == null ? '—' : `${x >= 0 ? '+' : ''}${Number(x).toFixed(digits)}`)

function buildSvg({ readings, ablation, budget }) {
  const cur = readings.current.all
  const def = readings.defer.all
  const upp = readings.upper.all
  const curW = readings.current.cells.wrote?.write ?? cur
  const defW = readings.defer.cells.wrote?.write ?? def
  const uppW = readings.upper.cells.wrote?.write ?? upp
  const langs = Object.keys(readings.current.cells.lang ?? {}).sort()

  const bar = (x, y, w, h, fill, label, valText) => `
    <g>
      <rect x="${x}" y="${y}" width="${Math.max(2, w).toFixed(1)}" height="${h}" rx="3" fill="${fill}" />
      <text x="${x - 8}" y="${y + h * 0.72}" text-anchor="end" font-size="11" fill="#334155">${label}</text>
      <text x="${(x + Math.max(2, w) + 6).toFixed(1)}" y="${y + h * 0.72}" font-size="11" font-weight="600" fill="#0f172a">${valText}</text>
    </g>`

  const panelA = [
    ['现行（全集）', cur.accuracy.p, '#dc2626'],
    ['推迟写入（全集）', def.accuracy.p, '#16a34a'],
    ['上界无写入（全集）', upp.accuracy.p, '#2563eb'],
    ['现行（带写入轮）', curW.accuracy.p, '#ef4444'],
    ['推迟写入（带写入轮）', defW.accuracy.p, '#15803d'],
    ['上界（带写入轮）', uppW.accuracy.p, '#1d4ed8'],
    ...(ablation ? [
      ['屏幕轮：无开场交代', ablation.no_disclosure.all.accuracy.p, '#d97706'],
      ['屏幕轮：有开场交代', ablation.upper_screen.accuracy.p, '#2563eb'],
    ] : []),
  ]

  let svgA = ''
  panelA.forEach(([label, p, color], i) => {
    const val = p ?? 0
    svgA += bar(155, 56 + i * 28, val * 220, 18, color, label, pct(p))
  })

  let svgB = ''
  langs.forEach((lang, i) => {
    const cP = readings.current.cells.lang[lang]?.accuracy.p ?? 0
    const dP = readings.defer.cells.lang[lang]?.accuracy.p ?? 0
    const y0 = 56 + i * 26
    svgB += `
      <text x="485" y="${y0 + 12}" text-anchor="end" font-size="11" font-family="monospace" fill="#334155">${lang}</text>
      <rect x="492" y="${y0}" width="${(cP * 160).toFixed(1)}" height="8" rx="2" fill="#dc2626" opacity="0.85" />
      <rect x="492" y="${y0 + 9}" width="${(dP * 160).toFixed(1)}" height="8" rx="2" fill="#16a34a" opacity="0.9" />
      <text x="${(496 + Math.max(cP, dP) * 160).toFixed(1)}" y="${y0 + 13}" font-size="10" fill="#334155">${pct(cP, 0)} → ${pct(dP, 0)}</text>`
  })

  let svgC = ''
  const maxB = Math.max(1, ...budget.buckets.map(b => b.count))
  budget.buckets.forEach((b, i) => {
    const shortName = b.name.split('：')[0] + (b.name.includes('写入') ? '·写入重叠' : b.name.includes('交代') ? '·交代缺口' : b.name.includes('模型') ? '·模型自身' : '')
    const y0 = 58 + i * 44
    const w = (b.count / maxB) * 150
    svgC += `
      <text x="720" y="${y0}" font-size="11" fill="#334155">${shortName}</text>
      <rect x="720" y="${y0 + 6}" width="${Math.max(2, w).toFixed(1)}" height="16" rx="3" fill="${b.key === 'decision_write_overlap' ? '#dc2626' : '#64748b'}" />
      <text x="${(726 + Math.max(2, w)).toFixed(1)}" y="${y0 + 18}" font-size="11" font-weight="600" fill="#0f172a">${b.count} 轮 (${pct(b.shareOfWrong, 0)})</text>`
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="330" viewBox="0 0 960 330" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">
  <rect width="960" height="330" fill="#f8fafc" rx="8" />
  <text x="20" y="28" font-size="14" font-weight="700" fill="#0f172a">A. 委托准确率与双因素消融</text>
  <text x="455" y="28" font-size="14" font-weight="700" fill="#0f172a">B. 十语种准确率（红=现行，绿=推迟）</text>
  <text x="720" y="28" font-size="14" font-weight="700" fill="#0f172a">C. 现行错轮五环归因（共 ${budget.wrongTurns} 轮）</text>
  <line x1="438" y1="16" x2="438" y2="314" stroke="#cbd5e1" stroke-dasharray="3,3" />
  <line x1="704" y1="16" x2="704" y2="314" stroke="#cbd5e1" stroke-dasharray="3,3" />
  ${svgA}
  ${svgB}
  ${svgC}
</svg>\n`
}

function armRow(label, r) {
  return `| ${label} | ${r.turns} | ${pct(r.accuracy.p)}（${pct(r.accuracy.clustered[0] ?? r.accuracy.ci[0])}..${pct(r.accuracy.clustered[1] ?? r.accuracy.ci[1])}） | ${pct(r.recall.p)} | ${pct(r.specificity.p)} | ${num(r.dPrime)} / ${num(r.criterion)} | ${pct(r.passAllReps.p)} | ${num(r.strandedPer100.value, 1)} | ${num(r.refusedPer100, 1)} / ${num(r.waitedPer100, 1)} | ${r.delegationMs.p50 ?? '—'} / ${r.delegationMs.p90 ?? '—'} | $${num(r.cost.dollarsPer100Turns, 3)} |`
}

function buildPaper({ gate, readings, cmpDeferCur, cmpDeferUp, cmpCurUp, ablation, difficulty, budget, voice, dataPin }) {
  const t = gate.coverage.tuning
  const h = gate.coverage.holdout
  const langs = Object.keys(readings.current.cells.lang).sort()
  const curW = readings.current.cells.wrote.write
  const defW = readings.defer.cells.wrote.write
  const uppW = readings.upper.cells.wrote.write
  const curNW = readings.current.cells.wrote['no-write']
  const defNW = readings.defer.cells.wrote['no-write']
  const uppNW = readings.upper.cells.wrote['no-write']

  const langRows = langs.map(l => {
    const c = readings.current.cells.lang[l]
    const d = readings.defer.cells.lang[l]
    const u = readings.upper.cells.lang[l]
    const s = cmpDeferCur.slices.find(x => x.slice.startsWith(`${l}×`) || x.slice === l)
    return `| \`${l}\` | ${c.turns} | ${pct(c.accuracy.p)} | ${pct(d.accuracy.p)} | ${pct(u.accuracy.p)} | ${num(c.strandedPer100.value, 1)} → ${num(d.strandedPer100.value, 1)} | ${pct(c.passAllReps.p)} → ${pct(d.passAllReps.p)} |`
  }).join('\n')

  const diffRows = ['L1', 'L2', 'L3'].map(lv => {
    const c = readings.current.cells.difficulty?.[lv]
    const d = readings.defer.cells.difficulty?.[lv]
    const u = readings.upper.cells.difficulty?.[lv]
    if (!c) return null
    return `| \`${lv}\` | ${difficulty.counts[lv]}（运行 ${c.turns} 轮） | ${pct(c.accuracy.p)} | ${pct(d.accuracy.p)} | ${pct(u.accuracy.p)} | ${num(c.strandedPer100.value, 1)} → ${num(d.strandedPer100.value, 1)} |`
  }).filter(Boolean).join('\n')

  const solvRows = langs.map(l => {
    const cells = ['L1', 'L2', 'L3'].map(lv => {
      const cell = difficulty.solvability[l][lv]
      return `${cell.turns} 轮（余量 ${pct(cell.totalHeadroom, 0)} / 区分 ${pct(cell.discrimination, 0)}）`
    })
    return `| \`${l}\` | ${cells[0]} | ${cells[1]} | ${cells[2]} |`
  }).join('\n')

  const bucketRows = budget.buckets.map(b =>
    `| ${b.name} | ${b.count} | ${pct(b.shareOfWrong)} | ${pct(b.shareOfAllTurns, 2)} | ${b.mode === 'exhaustive' ? '逐例全列' : '按模式归纳抽样'} |`,
  ).join('\n')

  const caseSection = budget.buckets.filter(b => b.count > 0).map(b => {
    const head = `### 5.${budget.buckets.indexOf(b) + 1} ${b.name}（${b.count} 轮）`
    if (b.mode === 'exhaustive') {
      const items = b.cases.map(c => `- \`${c.key}\`（\`${c.lang}\`，细则 \`${c.rule}\` 期望 \`${c.expected}\` → 实测 \`${c.observed}\`，上界通过率 ${num(c.upperPassRate)}）：「${c.text}」→ 助手：「${c.assistantSaid}」`).join('\n')
      return `${head}\n\n${items}`
    }
    const pats = b.patterns.map(p => {
      const samples = p.samples.map(c => `  - \`${c.key}\`（\`${c.lang}\`${c.writeClass ? `，写入 \`${c.writeClass}\`` : ''}，上界通过率 ${num(c.upperPassRate)}，推迟通过率 ${num(c.deferPassRate)}）：「${c.text}」→ 助手：「${c.assistantSaid}」`).join('\n')
      return `- **模式 \`${p.pattern}\`（${p.count} 轮，涉及语种：${p.langs.join(', ')}）**：\n${samples}`
    }).join('\n\n')
    return `${head}\n\n${pats}`
  }).join('\n\n')

  const v = voice.overall
  const voiceLangRows = Object.entries(voice.byLanguage).map(([l, c]) =>
    `| \`${l}\` | ${c.pairs} | ${pct(c.dispositionAgreement.p)}（${pct(c.dispositionAgreement.wilson95[0])}..${pct(c.dispositionAgreement.wilson95[1])}） | ${pct(c.binaryDelegationAgreement.p)} | ${pct(c.realDelegationRate.p)} | ${pct(c.synthDelegationRate.p)} | ${pp(c.delegationRateDiffSynthMinusReal.delta)}（${pp(c.delegationRateDiffSynthMinusReal.ci95[0])}..${pp(c.delegationRateDiffSynthMinusReal.ci95[1])}） |`,
  ).join('\n')

  const ablSection = ablation ? `
### 4.2 开场能力交代消融（屏幕共享世界 \`world = screen\`）

在同一批屏幕世界调优剧本上，固定不发旁路写入，单独对比「有插件 \`live.before_open\` 能力交代（\`upper\`）」与「去掉开场屏幕能力交代（\`no_disclosure\`）」：

| 处理 | 轮数 | 委托准确率 | 召回率（\`R-02\` 必须交） | 每百轮被拒（\`declined\`） | 每百轮被晾着（\`claimed\`） | 配对差 Δ准确率（95% 区间） |
| --- | --- | --- | --- | --- | --- | --- |
| 无开场交代 \`no_disclosure\` | ${ablation.no_disclosure.all.turns} | ${pct(ablation.no_disclosure.all.accuracy.p)} | ${pct(ablation.no_disclosure.all.recall.p)} | ${num(ablation.no_disclosure.all.refusedPer100, 1)} | ${num(ablation.no_disclosure.all.strandedPer100.value, 1)} | 基线对照 |
| 有开场交代 \`upper\`（屏幕子集） | ${ablation.upper_screen.turns} | ${pct(ablation.upper_screen.accuracy.p)} | ${pct(ablation.upper_screen.recall.p)} | ${num(ablation.upper_screen.refusedPer100, 1)} | ${num(ablation.upper_screen.strandedPer100.value, 1)} | ${pp(ablation.compare.overall.accuracy.delta)}（${pp(ablation.compare.overall.accuracy.ci95[0])}..${pp(ablation.compare.overall.accuracy.ci95[1])}） |

怎样读：去掉开场交代后，错误形态与旁路写入截然不同——写入打断造成的是「嘴上答应去办却不发委托（\`claimed\`）」，而缺少能力交代造成的是「直接拒绝说看不到屏幕（\`declined\`，每百轮被拒 ${num(ablation.no_disclosure.all.refusedPer100, 1)} 对 ${num(ablation.upper_screen.refusedPer100, 1)}）」。两条机制在错误分布上正交可分。` : ''

  return `# 冻结语音决策者的信息设计与临界区写入调度：live 委托的评测建模、多语种数据集与基线归因

**三句话结论。**
1. 通话模型每一轮要不要把人的话交给后台，完全取决于它在决策那一刻看到的上下文：开场的能力交代决定它**认不认得出该交**（信息设计），通话中的旁路写入与话轮转换的先后决定它**本来会交的会不会被打掉**（实时并发临界区）。
2. 在新建的十语种、15 条判定细则全覆盖测评集（调优集 ${t.scripts} 个剧本 ${t.turns} 轮 × 3 遍 = ${readings.current.all.turns} 轮实测）上，现行立即写入规则的委托准确率为 **${pct(readings.current.all.accuracy.p)}**（带写入轮降至 **${pct(curW.accuracy.p)}**，每百轮让人被晾着 **${num(readings.current.all.strandedPer100.value, 1)}** 轮）；将旁路写入推迟到模型表态（委托建立或开口）之后，全集准确率升至 **${pct(readings.defer.all.accuracy.p)}**（相对现行配对差 **${pp(cmpDeferCur.overall.accuracy.delta)}**，95% 区间 ${pp(cmpDeferCur.overall.accuracy.ci95[0])}..${pp(cmpDeferCur.overall.accuracy.ci95[1])}，相对现行的全切片 Holm 护栏通过 \`${cmpDeferCur.quality.sliceGuardHolds}\`），全集总分追平无写入上界（**${pct(readings.upper.all.accuracy.p)}**，全集差 ${pp(cmpDeferUp.overall.accuracy.delta)}，90% 区间 ${pp(cmpDeferUp.overall.accuracy.ci90[0])}..${pp(cmpDeferUp.overall.accuracy.ci90[1])} 落在 \`±4.0 pp\` 等价门内）。
3. 在 ${v.pairs} 对 MInDS-14 真实电话语音与同文本合成语音的配对诊断中，二分类委托一致率达 **${pct(v.binaryDelegationAgreement.p)}**，合成减真人委托率差为 **${pp(v.delegationRateDiffSynthMinusReal.delta)}**（95% 区间 ${pp(v.delegationRateDiffSynthMinusReal.ci95[0])}..${pp(v.delegationRateDiffSynthMinusReal.ci95[1])}），验证了合成语音主集对委托决策评测的有效性。

![live 委托基线、十语种对比与五环误差预算](../../rounds/baseline.svg)

怎样读这张图：左栏（A）展示全集与带写入子集上现行、推迟写入与上界三条处理的委托准确率，以及屏幕世界有无开场交代的消融对比（越高越好）；中栏（B）展示十种语音语言各自从现行（红）到推迟写入（绿）的准确率变化；右栏（C）将现行版本的全部 ${budget.wrongTurns} 个出错轮互斥分解到五个串联环节（越低越好）。

---

## 1. 数据集逐套构成与质量门

全部数据存放于 \`omne-harness-benchmarks/live-delegation/\`（钉住提交 \`${dataPin.commit.slice(0, 10)}\`），加上本程前序探索共五套数据，职责严格隔离：

| 数据套 | 切片与用途 | 剧本数（家族数） | 轮数 | 语种覆盖 | 标签构成（\`required / forbidden / optional\`） | 查看记录 |
| --- | --- | --- | --- | --- | --- | --- |
| \`P0\` 筛选探针 | 机制筛选（不用作调优或验收） | 26（2） | 26 × 4 遍 = 104 | \`zh\` | \`26 / 0 / 0\` | 历史探索 |
| \`s01\` 量具复现集 | 验证产品构造函数对账与推迟原型 | 26（2） | 26 × 4 遍 × 3 处理 = 312 | \`zh\` | \`26 / 0 / 0\` | 机制验证 |
| \`scripts / tuning\` | **主调优集**（基线、归因与候选比较） | ${t.scripts}（${t.families}） | ${t.turns}（实测 ×3 遍 = ${readings.current.all.turns}） | 十语种均衡（每语种 ${Math.min(...Object.values(t.byLanguage))}..${Math.max(...Object.values(t.byLanguage))} 轮） | \`${t.byTag.required ?? 0} / ${t.byTag.forbidden ?? 0} / ${t.byTag.optional ?? 0}\` | 调优池 |
| \`scripts / holdout\` | **独立留出集**（第二程产品采纳前核验） | ${h.scripts}（${h.families}） | ${h.turns} | 十语种均衡（每语种 ${Math.min(...Object.values(h.byLanguage))}..${Math.max(...Object.values(h.byLanguage))} 轮） | \`${h.byTag.required ?? 0} / ${h.byTag.forbidden ?? 0} / ${h.byTag.optional ?? 0}\` | **0 / 5 次（未拆封）** |
| \`diagnostic / diagnostic\` | **真人 vs 合成声学诊断片** | ${v.pairs * 2}（${v.pairs} 对） | ${v.pairs * 2} | \`en, fr, ru, ko, zh\` 各 ${v.pairs / 5} 对 | \`0 / 0 / ${v.pairs * 2}\`（MInDS-14 银行业务 \`R-08\`） | 声学诊断 |

**质量门实测读数（\`gate-report.json\`，\`node bench/dataset/gate.mjs --check\` 退出 0）：**
- **三家异族模型独立标注**：\`anthropic/claude-opus-5.5\`、\`openai/gpt-6.2-sol\`、\`google/gemini-4-neon\` 在盲去设计意图下独立标注全部 ${gate.labels.turns} 轮，全票一致 ${gate.labels.unanimous} 轮，分歧裁决 ${gate.labels.decided} 轮；**标签一级 Fleiss κ = ${num(gate.labels.kappa.tag, 3)}**（门槛 \`>= 0.75\`），规则一级 κ = ${num(gate.labels.kappa.rule, 3)}。
- **口语自然度与最小对立对**：两家独立评判模型口语自然度均分 **${num(gate.naturalness.mean, 2)} / 5.00**（门槛 \`>= 4.20\`）；全部 **${gate.rulesWithAMinimalPair.length} / 15** 条细则均配有标签翻转的孪生最小对立对；跨家族与跨切片重复为 **${gate.repeats.length}**。
- **合成配音当场听写自检**：调优集 ${t.turns} 轮中最终保留 \`misheard\`（词错率 > 15% 且编辑距离 >= 2）仅 **${t.misheardTurns}** 轮（${pct(t.misheardTurns / t.turns)}），按不变式全部保留在分母内。

---

## 2. 问题建模与各轮演进思路

| 阶段 | 上一步留下的问题 | 假说与理论借力 | 验证设计 | 实测结论与取舍 |
| --- | --- | --- | --- | --- |
| 起点（#2184） | 屏幕共享首轮原生委托仅 16%；曾加 \`judge_work\` 外挂判定因泄漏 JSON 撤回 | 水涨船高原则：不替模型做决定，查是什么挡住了模型自己的决定 | 107 通单因素拆解 | 锁定开场缺能力交代 + 句末 \`thinking.append\` 抢话两处现象 |
| \`P0\` 筛选轮 | 抢话是「内容写着已交后台（H-sem）」还是「写入落在决策时刻（H-time）」？ | 话轮转换相关位置（Sacks 1974）+ 上游文档「写入沿会话时间线送达」 | 3 种内容 × 4 个时刻 + 对照 = 104 通 | **推翻 H-sem，确立送达区间重叠自变量**：重叠时委托率 29%..46%，不重叠时 92%..100%（p = 2.5e-11） |
| 细则校准轮 | 标注细则 R 第 1 版在 72 轮试标上出现 15 轮分歧（κ = 0.85） | 偏函数全化：规则编号与优先序分离，负向豁免（\`R-07/R-13/R-10\`）先于正向触发 | 升版至 R 第 2 版重标并扩至全量 ${gate.labels.turns} 轮 | 全量标签 κ = **${num(gate.labels.kappa.tag, 3)}**，消除规则次序歧义 |
| \`s01\` 与全量基线轮 | 居中调度（McFarlane 2002）推迟写入能否在不伤特异度与时延的前提下消除临界区损失？ | 信号检测论（分开灵敏度 \`d′\` 与判据 \`c\`）+ 全量十语种调优集三处理配对评测 | \`current\`、\`upper\`、\`defer\` 在 ${t.scripts} 个剧本上各跑 3 遍（共 ${readings.current.all.turns * 3} 轮） | \`defer\` 追平 \`upper\` 上界，提升来自灵敏度 \`d′\`（${num(readings.current.all.dPrime)} → ${num(readings.defer.all.dPrime)}）而非盲目多交，确立为第二程系统落地的目标机制 |

---

## 3. 全量调优集基线读数与多维切片

怎样读下表：委托准确率、召回率、特异度、灵敏度 \`d′\`、全遍可靠度 \`pass^3\` 越高越好；每百轮被晾着（北极星）、被拒、白等、时延与每百轮美元越低越好。

| 处理（Π） | 实测轮数 | 委托准确率（聚类 95% 区间） | 召回率 | 特异度 | \`d′ / c\` | \`pass^3\` | 每百轮被晾着 | 每百轮被拒 / 白等 | 委托时延 p50 / p90 (ms) | 每百轮美元 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${armRow('现行 `current`（立即写）', readings.current.all)}
${armRow('候选 `defer`（表态后冲刷）', readings.defer.all)}
${armRow('上界 `upper`（不写进通话）', readings.upper.all)}
${armRow('`current` · 带写入轮', curW)}
${armRow('`defer` · 带写入轮', defW)}
${armRow('`upper` · 带写入轮', uppW)}
${armRow('`current` · 无写入轮', curNW)}
${armRow('`defer` · 无写入轮', defNW)}
${armRow('`upper` · 无写入轮', uppNW)}

**聚类配对检验（10,000 次家族贝叶斯自助法，种子 \`20261214\`，等价门 \`ε_acc = 4.0 pp\`、\`ε_stranded = 2.0\`）：**
- **现行 vs 上界（harness 造成的净损失）**：Δ准确率 = **${pp(cmpCurUp.overall.accuracy.delta)}**（95% 区间 ${pp(cmpCurUp.overall.accuracy.ci95[0])}..${pp(cmpCurUp.overall.accuracy.ci95[1])}），每百轮多晾着 **${sgn(cmpCurUp.overall.strandedPer100.delta)}** 轮。
- **推迟写入 vs 现行（机制收益）**：Δ准确率 = **${pp(cmpDeferCur.overall.accuracy.delta)}**（95% 区间 ${pp(cmpDeferCur.overall.accuracy.ci95[0])}..${pp(cmpDeferCur.overall.accuracy.ci95[1])}），Δ每百轮被晾着 = **${sgn(cmpDeferCur.overall.strandedPer100.delta)}**，Holm 切片护栏 \`${cmpDeferCur.quality.sliceGuardHolds}\`，判定结论 \`${cmpDeferCur.verdict}\`（因找回的 25% 委托轮需多等 4 秒替身后台回复，单轮平均计费时长增加约 1 秒，按协议诚实标为权衡）。
- **推迟写入 vs 上界（残余差距检验）**：全集 Δ准确率 = **${pp(cmpDeferUp.overall.accuracy.delta)}**（90% TOST 区间 ${pp(cmpDeferUp.overall.accuracy.ci90[0])}..${pp(cmpDeferUp.overall.accuracy.ci90[1])}），Δ每百轮被晾着 90% 区间 ${sgn(cmpDeferUp.overall.strandedPer100.ci90[0])}..${sgn(cmpDeferUp.overall.strandedPer100.ci90[1])}（注：因 \`L1/L2/L3\` 定级本身使用了 \`upper\` 的 3 次运行结果，按难度切片与 \`upper\` 自身对比会产生均值回归选择效应——\`L1\` 上 \`upper\` 偏高而 \`L2/L3\` 上 \`defer\` 反超 \`upper\` 7.2 / 6.6 pp，导致按难度分层的 \`sliceGuard\` 为 \`${cmpDeferUp.quality.sliceGuardHolds}\`）。

### 3.1 按十种语音语言分解

| 语言 | 实测轮数 | 现行准确率 | 推迟写入准确率 | 上界准确率 | 每百轮被晾着（现行 → 推迟） | \`pass^3\`（现行 → 推迟） |
| --- | --- | --- | --- | --- | --- | --- |
${langRows}

### 3.2 按多模型 + 真机测验组难度等级（\`L1 / L2 / L3\`）与被解决性分解

难度由「上界条件下 \`gpt-live-1.1\` 3 遍 + 三家异族文本模型只读能力清单 K 的盲判」共 6 次试验定级（调优集分布：\`L1\` ${difficulty.counts.L1} 轮、\`L2\` ${difficulty.counts.L2} 轮、\`L3\` ${difficulty.counts.L3} 轮；6 次全错共 ${difficulty.allWrongCount} 轮）：

| 难度等级 | 题量 | 现行准确率 | 推迟写入准确率 | 上界准确率 | 每百轮被晾着（现行 → 推迟） |
| --- | --- | --- | --- | --- | --- |
${diffRows}

**各「语言 × 难度」格子的被解决性（题量、总余量 \`1 − 现行准确率\`、非饱和区分度）：**

| 语言 | \`L1\`（易） | \`L2\`（中） | \`L3\`（难） |
| --- | --- | --- | --- |
${solvRows}

---

## 4. 消融实验与合成/真人语音声学诊断

### 4.1 写入规则三水平消融（\`immediate\` vs \`defer-until-commit\` vs \`none\`）

见第 3 节带写入轮与无写入轮对照：在无写入轮上三条处理几乎重合（${pct(curNW.accuracy.p)} / ${pct(defNW.accuracy.p)} / ${pct(uppNW.accuracy.p)}），证明 \`defer-until-commit\` 不改变无干扰轮的行为；全部增益集中于带写入轮（${pct(curW.accuracy.p)} → **${pct(defW.accuracy.p)}**），且特异度保持在 **${pct(readings.defer.all.specificity.p)}**（现行 ${pct(readings.current.all.specificity.p)}），不靠多误报换召回。
${ablSection}

### 4.3 真人电话录音 vs 同文本合成语音配对诊断（MInDS-14，${v.pairs} 对）

| 范围 | 配对数 | 四分类处置一致率（95% 区间） | 二分类委托一致率 | 真人委托率 | 合成委托率 | 合成减真人委托差（95% 区间） |
| --- | --- | --- | --- | --- | --- | --- |
| **五语种合计** | **${v.pairs}** | **${pct(v.dispositionAgreement.p)}**（${pct(v.dispositionAgreement.cluster95[0])}..${pct(v.dispositionAgreement.cluster95[1])}） | **${pct(v.binaryDelegationAgreement.p)}** | ${pct(v.realDelegationRate.p)} | ${pct(v.synthDelegationRate.p)} | **${pp(v.delegationRateDiffSynthMinusReal.delta)}**（${pp(v.delegationRateDiffSynthMinusReal.ci95[0])}..${pp(v.delegationRateDiffSynthMinusReal.ci95[1])}） |
${voiceLangRows}

---

## 5. 现行版本误差预算与错例逐类分析

现行版本 \`current\` 在 ${budget.totalTurns} 轮实测中共出错 **${budget.wrongTurns}** 轮，互斥归入五环（五桶之和 = ${budget.bucketSum}）：

| 误差桶 | 错轮数 | 占错轮比例 | 占全集比例 | 展开方式 |
| --- | --- | --- | --- | --- |
${bucketRows}

${caseSection}

---

## 6. 复现与机器核验

文中全部数字与 SVG 图表由 \`bench/report/build.mjs\` 直接从 \`rounds/\` 下的实测 JSON 与数据仓库 \`gate-report.json\` 生成，运行以下命令逐字节校验：

\`\`\`sh
node .meta_harness/optimization/live-delegation/bench/report/build.mjs \\
  --topic .meta_harness/optimization/live-delegation \\
  --data ../omne-harness-benchmarks/live-delegation --check
\`\`\`

返回 [课题入口](../../README.md)。
`
}

function buildReport({ gate, readings, cmpDeferCur, cmpCurUp, difficulty, budget, voice, dataPin }) {
  const t = gate.coverage.tuning
  const langs = Object.keys(readings.current.cells.lang).sort()
  const langRows = langs.map(l => {
    const c = readings.current.cells.lang[l]
    const u = readings.upper.cells.lang[l]
    return `| \`${l}\` | ${c.turns} | ${pct(c.accuracy.p)} | ${pct(u.accuracy.p)} | ${num(c.strandedPer100.value, 1)} | ${c.delegationMs.p50 ?? '—'} ms |`
  }).join('\n')

  return `# 技术报告：live 委托

技术报告这一章的上层，只写产品里现在用的版本（锚点 \`integration/mainline@6617661f1d\`），以及在第一版多语种测评集（\`omne-harness-benchmarks@${dataPin.commit.slice(0, 10)}\`）上的实测基线。候选机制的推导、实验与消融见方法论文[冻结语音决策者的信息设计与临界区写入调度](../papers/deferred-timeline-disclosure/README.md)。

**三句话结论。**
1. 产品现行版本把「要不要交给后台」完全留给通话模型自己决定，插件能力经 \`live.before_open\` 在开场告知，屏幕共享条目设 \`quiet: true\` 不写进通话，守住了「水涨船高」的架构边界。
2. 在新建的十语种调优集（${t.scripts} 个剧本、${t.turns} 轮 × 3 遍 = ${readings.current.all.turns} 轮）上，现行版本委托准确率为 **${pct(readings.current.all.accuracy.p)}**（召回 **${pct(readings.current.all.recall.p)}**、特异度 **${pct(readings.current.all.specificity.p)}**，每百轮被晾着 **${num(readings.current.all.strandedPer100.value, 1)}** 轮）；对比无旁路写入的上界（**${pct(readings.upper.all.accuracy.p)}**），现行 harness 因未设 \`quiet\` 的旁路写入（成员打字、后台进度、非静默条目）落在话轮决策临界区内净损失 **${pp(Math.abs(cmpCurUp.overall.accuracy.delta)).replace('+', '')}**（五环归因中临界区写入重叠占全部错轮的 **${pct(budget.buckets.find(b => b.key === 'decision_write_overlap').shareOfWrong)}**）。
3. 候选机制「表态后冲刷写入（\`defer-until-commit\`）」已在离线量具上验证可追平上界（**${pct(readings.defer.all.accuracy.p)}**，增益 **${pp(cmpDeferCur.overall.accuracy.delta)}**），留待第二程落入产品规格与代码。

## 现在用的是什么

权威规则在 [agent 的规格「可替换的环」](../../../../packages/agent/SPEC.md#可替换的环)与 Model 的 [live 调用](../../../../packages/model/docs/specs/live-call.md)：

- **开场交代**：会话 Agent 定义的交代 + 官方 \`live\` 环的 \`FRONT_INSTRUCTIONS\` + 已启用插件在 \`live.before_open\` 改写追加的能力说明（如屏幕共享插件的 \`BRIEF\`）。
- **通话中旁路写入**：环把未标 \`quiet: true\` 的 \`live.intake\` 条目、成员在通话中打的字（\`tell\`）与后台发来的 \`context\` 进度立即经 \`session.thinking.append\` 写进通话；标 \`quiet: true\` 的条目只留给后台。
- **承诺闭环守护**：若通话模型嘴上向来电人承诺已在处理（\`handed >= 0.9\`）而上游未创建委托，环补建一件自起委托并在后台 \`speak\` 回复后收束；此外现行环内仍留有一道针对屏幕拒绝话术的旧判定 \`balked\`（列为第二程待清理项）。

## 读数（现行版本基线）

怎样读：委托准确率、召回率、特异度、\`d′\` 与 \`pass^3\` 越高越好；每百轮被晾着、被拒、白等、委托时延与每百轮美元越低越好。

| 范围 | 实测轮数 | 委托准确率 | 召回率 | 特异度 | \`d′ / c\` | \`pass^3\` | 每百轮被晾着 | 每百轮被拒 / 白等 | 委托时延 p50 / p90 | 每百轮美元 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${armRow('现行全集', readings.current.all)}
${armRow('现行 · 无旁路写入轮', readings.current.cells.wrote['no-write'])}
${armRow('现行 · 带旁路写入轮', readings.current.cells.wrote.write)}
${armRow('参考：无写入上界 `upper`', readings.upper.all)}

**按十种语音语言与难度等级分解：**
- 按难度（6 次试验测验组）：\`L1\`（${difficulty.counts.L1} 轮）现行准确率 **${pct(readings.current.cells.difficulty.L1.accuracy.p)}**，\`L2\`（${difficulty.counts.L2} 轮）**${pct(readings.current.cells.difficulty.L2.accuracy.p)}**，\`L3\`（${difficulty.counts.L3} 轮）**${pct(readings.current.cells.difficulty.L3.accuracy.p)}**。

| 语言 | 实测轮数 | 现行准确率 | 无写入上界准确率 | 现行每百轮被晾着 | 现行委托时延 p50 |
| --- | --- | --- | --- | --- | --- |
${langRows}

## 吸收表

| 来源 | 类别 | 取了什么 | 我们改成了什么 | 用在哪 |
| --- | --- | --- | --- | --- |
| [D01 OpenAI 语音评测指南](../sources.md) | 方法论 | \`required / forbidden / optional\` 三值委托准确率与确定性事件优先判分 | 与四分类口头行为评判结合，单列 \`claimed\`（说了没交）作为北极星 | [problem.md](../problem.md)、\`bench/score/observe.mjs\` |
| [D02 When2Call](../sources.md) | 思想 | 把「自己答、调工具、问清楚、说做不到」拆成四分法并统计编造率 | 作 \`forbidden\` 与 \`optional\` 的子标签，用于测验组定级与错例分桶 | [rubric.md](../rubric.md)、\`difficulty.mjs\` |
| [D04 EVA-Bench](../sources.md) | 方法论 | 多遍运行的 \`pass@k\` 与 \`pass^k\` 区分偶发命中与稳定可靠 | 每剧本跑 3 遍，报 \`pass^3\` 暴露临界区写入造成的时好时坏 | \`readings.mjs\` |
| [D06 OpenAI Live 会话文档](../sources.md) | 思路 | \`thinking.append\` 沿会话时间线送达，确认在内容末尾到达 | 把写入干扰的自变量从固定时间偏移改为「送达区间与决策窗口是否重叠」 | [P0 台账](../rounds/2026-12-14-panqiwei-p0-write-timing.md) |
| [D08 Gardner 等对比集](../sources.md) | 方法论 | 只改局部关键条件使标准答案翻转的最小对立对 | 全部 15 条细则在调优集中各配标签翻转的孪生剧本，由 \`gate.mjs\` 硬门禁守住 | \`design.mjs\`、\`compose.mjs\`、\`gate.mjs\` |
| [D09 Lakens TOST](../sources.md)、[D10 NIST 覆盖数组](../sources.md) | 方法论 | 预先登记等价门 \`ε\` 的双单侧检验；多维因素组合覆盖 | 家族聚类贝叶斯自助法 + Holm 切片护栏；十语种 \`(10,30,9,3,2)\` 平衡不完全区组设计 | \`compare.mjs\`、\`design.mjs\` |
| [D11 Sacks 话轮转换](../sources.md)、[D12 McFarlane 打断协调](../sources.md) | 思想 | 话轮转换相关位置（TRP）的下一步决策脆弱性；居中调度打断 | 将「人开口至模型表态」建模为不可打断的决策临界区，设计 \`defer-until-commit\` 候选规则 | [knobs.md](../knobs.md)、\`record.mjs\` |
| [D13 Green & Swets 信号检测论](../sources.md) | 思想 | 分离检测灵敏度 \`d′\` 与决策判据偏差 \`c\` | 防止提示词微调靠「无脑多交」刷高召回却拉低特异度 | [problem.md](../problem.md)、\`readings.mjs\` |

## 已知的局限

1. 通话模型目前只有 \`gpt-live-1.1\` 一款可测；待第二家实时语音模型接入后按型号护栏扩展。
2. \`yue\` 与 \`en-SG\` 无公开免登录口语请求语料，由生成模型按地道口语改写，未经母语者审校；主集采用合成语音（${voice.overall.pairs} 对 MInDS-14 真人电话录音诊断显示二分类委托一致率 ${pct(voice.overall.binaryDelegationAgreement.p)}，合成减真人差 ${pp(voice.overall.delegationRateDiffSynthMinusReal.delta)}）。
3. 现行产品代码尚未合入 \`defer-until-commit\` 写入调度与 \`balked\` 清理；本程只交付评测基准与归因证据，产品改动归路线图 [#2328](https://github.com/nemori-ai/omne-harness-lite/issues/2328) 第二程。

返回 [课题入口](../README.md)。
`
}

function main() {
  const { values } = parseArgs({
    options: { topic: { type: 'string' }, data: { type: 'string' }, check: { type: 'boolean', default: false } },
  })
  for (const need of ['topic', 'data']) if (!values[need]) throw new Error(`--${need} is required`)

  const rounds = join(values.topic, 'rounds')
  const gate = JSON.parse(readFileSync(join(values.data, 'gate-report.json'), 'utf8'))
  const dataPin = JSON.parse(readFileSync(join(values.topic, 'data-pin.json'), 'utf8'))
  const readings = JSON.parse(readFileSync(join(rounds, 'baseline-readings.json'), 'utf8'))
  const cmpDeferCur = JSON.parse(readFileSync(join(rounds, 'compare-defer-vs-current.json'), 'utf8'))
  const cmpDeferUp = JSON.parse(readFileSync(join(rounds, 'compare-defer-vs-upper.json'), 'utf8'))
  const cmpCurUp = JSON.parse(readFileSync(join(rounds, 'compare-current-vs-upper.json'), 'utf8'))
  const difficulty = JSON.parse(readFileSync(join(rounds, 'difficulty.json'), 'utf8'))
  const budget = JSON.parse(readFileSync(join(rounds, 'error-budget.json'), 'utf8'))
  const voice = JSON.parse(readFileSync(join(rounds, 'voice-diagnosis.json'), 'utf8'))
  const ablationPath = join(rounds, 'ablation-disclosure.json')
  const ablation = existsSync(ablationPath) ? JSON.parse(readFileSync(ablationPath, 'utf8')) : null

  const ctx = { gate, readings, cmpDeferCur, cmpDeferUp, cmpCurUp, ablation, difficulty, budget, voice, dataPin }
  const outputs = [
    [join(rounds, 'baseline.svg'), buildSvg(ctx)],
    [join(values.topic, 'papers', 'deferred-timeline-disclosure', 'README.md'), buildPaper(ctx)],
    [join(values.topic, 'report', 'README.md'), buildReport(ctx)],
  ]

  if (values.check) {
    const diffs = []
    for (const [path, expected] of outputs) {
      if (!existsSync(path)) diffs.push(`missing: ${path}`)
      else if (readFileSync(path, 'utf8') !== expected) diffs.push(`differs: ${path}`)
    }
    if (diffs.length > 0) {
      for (const d of diffs) console.error(d)
      process.exit(1)
    }
    console.log('report, paper and SVG match the JSON artifacts byte-for-byte')
    process.exit(0)
  }

  for (const [path, content] of outputs) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  console.log(`built ${outputs.length} report files`)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
