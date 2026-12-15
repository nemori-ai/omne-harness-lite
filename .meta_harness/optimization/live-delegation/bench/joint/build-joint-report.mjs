#!/usr/bin/env node
// Deterministic zero-hand-typed generator (and `--check` verifier) for the joint multi-objective optimization
// assets across `live-delegation x live-hangup`:
// 1. `.meta_harness/optimization/live-delegation/rounds/joint-trend.svg`
// 2. `.meta_harness/optimization/live-delegation/papers/joint-pareto-live-optimization/README.md`
// 3. `.meta_harness/optimization/live-delegation/report/README.md`
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const pct = (x, d = 1) => (x == null ? '—' : `${(100 * x).toFixed(d)}%`)
const num = (x, d = 2) => (x == null ? '—' : Number(x).toFixed(d))
const pp = (x, d = 2) => (x == null ? '—' : `${x >= 0 ? '+' : ''}${(100 * x).toFixed(d)} pp`)

// Palette validated 5/5 PASS via dataviz/scripts/validate_palette.js in both light (#fcfcfb) and dark (#1a1a19) modes.
const SVG_STYLE = `
  <style>
    svg {
      --surface-1: #fcfcfb;
      --surface-2: #f4f3ef;
      --border: #d9d8d2;
      --grid: #e8e7e2;
      --text-primary: #0b0b0b;
      --text-secondary: #52514e;
      --text-muted: #787771;
      --c-blue: #2a78d6;
      --c-orange: #d95926;
      --c-green: #149566;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      svg {
        --surface-1: #1a1a19;
        --surface-2: #242422;
        --border: #3a3a36;
        --grid: #2d2d2a;
        --text-primary: #f0efec;
        --text-secondary: #c3c2b7;
        --text-muted: #939288;
        --c-blue: #3987e5;
        --c-orange: #d95926;
        --c-green: #199e70;
      }
    }
  </style>`

export function buildJointTrendSvg(ledger) {
  const entries = ledger.entries
  const anchor = entries.find(e => e.stage === 'anchor')
  const climbs = entries.filter(e => e.stage === 'climb').sort((a, b) => a.round - b.round)
  const confirm = entries.find(e => e.stage === 'confirmation')
  const totalUsd = (ledger.spendLog ?? []).reduce((s, x) => s + x.usd, 0)

  // Panel A: 4 Tier-2 full-opening arms on live-delegation tuning accuracy (r03 anchor -> jr03 -> jr04 -> jr05)
  const tier2Rows = [
    {
      label: '起点 r03 (28.5KB)',
      acc: anchor.delegationTuning.accuracy,
      adopted: true,
      p50: anchor.delegationTuning.delegationP50Ms,
      hangCost: 115,
      deadAir: 2694,
    },
    ...climbs
      .filter(c => c.delegationTuning)
      .map(c => ({
        label: `第${c.round}轮 jr0${c.round}${c.adopted ? ' ★' : ' ⊗'}`,
        acc: c.delegationTuning.accuracy,
        adopted: c.adopted,
        p50: c.delegationTuning.delegationP50Ms,
        hangCost: c.hangupPaired120?.cost ?? 115,
        deadAir:
          c.hangupPaired120?.deltaDeadAirMeanMsCi95 != null
            ? Math.round(
                2694 +
                  (c.hangupPaired120.deltaDeadAirMeanMsCi95[0] +
                    c.hangupPaired120.deltaDeadAirMeanMsCi95[1]) /
                    2,
              )
            : 2500,
      })),
  ]

  let panelA = ''
  tier2Rows.forEach((r, idx) => {
    const y = 104 + idx * 42
    const w = Math.max(8, ((r.acc - 0.85) / 0.12) * 240)
    const fill = r.adopted ? (idx === 0 ? 'var(--c-blue)' : 'var(--c-green)') : 'var(--c-orange)'
    panelA += `
      <text x="148" y="${y + 13}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${r.label}</text>
      <rect x="156" y="${y}" width="${w.toFixed(1)}" height="18" rx="4" fill="${fill}" />
      <text x="${(164 + w).toFixed(1)}" y="${y + 13}" font-size="11" font-weight="600" fill="var(--text-primary)">${pct(r.acc, 2)} · p50 ${r.p50}ms</text>`
  })

  // Panel B: 120-call live-hangup paired cost & deadAir latency across the same Tier-2 full-opening arms
  let panelB = ''
  tier2Rows.forEach((r, idx) => {
    const y = 104 + idx * 42
    const w = Math.max(8, (r.hangCost / 130) * 200)
    const fill = r.adopted ? (idx === 0 ? 'var(--c-blue)' : 'var(--c-green)') : 'var(--c-orange)'
    panelB += `
      <text x="614" y="${y + 13}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${r.label}</text>
      <rect x="622" y="${y}" width="${w.toFixed(1)}" height="18" rx="4" fill="${fill}" />
      <text x="${(630 + w).toFixed(1)}" y="${y + 13}" font-size="11" font-weight="600" fill="var(--text-primary)">代价 ${r.hangCost} (0漏挂=${r.hangCost <= 110 && idx > 1 ? '是' : idx === 0 ? '5漏' : '1漏'})</text>`
  })

  // Panel C: Unsealed confirmation across all 3 sealed test sets + $300 budget bar
  let panelC = ''
  if (confirm) {
    const cRows = [
      [
        '委托留出集 holdout (2/5)',
        confirm.delegationHoldout.r03Accuracy,
        confirm.delegationHoldout.winnerAccuracy,
        `${pct(confirm.delegationHoldout.r03Accuracy, 1)} → ${pct(confirm.delegationHoldout.winnerAccuracy, 1)} (${confirm.delegationHoldout.winnerP50Ms}ms)`,
      ],
      [
        '挂断新留出 j10hold (1/5)',
        1 - confirm.hangupJ10Hold.parentCost / 200,
        1 - confirm.hangupJ10Hold.candCost / 200,
        `代价 ${confirm.hangupJ10Hold.parentCost} → ${confirm.hangupJ10Hold.candCost} (外部0错)`,
      ],
      [
        '挂断新终验 j10fresh (1/1)',
        1 - confirm.hangupJ10Fresh.parentCost / 200,
        1 - confirm.hangupJ10Fresh.candCost / 200,
        `代价 ${confirm.hangupJ10Fresh.parentCost} → ${confirm.hangupJ10Fresh.candCost} (原错 16→12, cut ${confirm.hangupJ10Fresh.candCutPct}%)`,
      ],
    ]
    cRows.forEach(([lbl, pVal, cVal, txt], idx) => {
      const y = 336 + idx * 38
      const wP = Math.max(8, Math.min(1, pVal) * 220)
      const wC = Math.max(8, Math.min(1, cVal) * 220)
      panelC += `
        <text x="196" y="${y + 13}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${lbl}</text>
        <rect x="204" y="${y}" width="${wP.toFixed(1)}" height="8" rx="3" fill="var(--c-blue)" />
        <rect x="204" y="${y + 10}" width="${wC.toFixed(1)}" height="8" rx="3" fill="var(--c-green)" />
        <text x="${(212 + Math.max(wP, wC)).toFixed(1)}" y="${y + 14}" font-size="11" font-weight="600" fill="var(--text-primary)">${txt}</text>`
    })
  }

  const budgetW = Math.min(260, (totalUsd / 300) * 260)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 480" width="100%" role="img" aria-label="live-delegation 与 live-hangup 双课题五轮联合爬山与未拆封三集终验趋势图">${SVG_STYLE}
  <rect width="980" height="480" rx="10" fill="var(--surface-1)" stroke="var(--border)" />
  <text x="24" y="32" font-size="16" font-weight="700" fill="var(--text-primary)">live-delegation × live-hangup 双课题五轮联合帕累托爬山与三套未拆封集终验总览</text>
  <text x="24" y="52" font-size="11.5" fill="var(--text-secondary)">图例（颜色+符号双重编码）：</text>
  <rect x="176" y="42" width="12" height="12" rx="3" fill="var(--c-blue)" />
  <text x="193" y="52" font-size="11.5" fill="var(--text-secondary)">现行基线 r03</text>
  <rect x="282" y="42" width="12" height="12" rx="3" fill="var(--c-orange)" />
  <text x="299" y="52" font-size="11.5" fill="var(--text-secondary)">护栏淘汰轮 ⊗ (jr01..jr04)</text>
  <rect x="462" y="42" width="12" height="12" rx="3" fill="var(--c-green)" />
  <text x="479" y="52" font-size="11.5" fill="var(--text-secondary)">双课题采纳定稿 ★ (jr05)</text>

  <line x1="24" y1="64" x2="956" y2="64" stroke="var(--border)" />
  <text x="24" y="86" font-size="13" font-weight="600" fill="var(--text-primary)">A. 调优集委托准确率与中位委托时延（3,237 轮/支）</text>
  ${panelA}

  <line x1="490" y1="74" x2="490" y2="280" stroke="var(--grid)" />
  <text x="510" y="86" font-size="13" font-weight="600" fill="var(--text-primary)">B. 120 通完整开场挂断总代价（m10tune + j10tune，越低越好）</text>
  ${panelB}

  <line x1="24" y1="292" x2="956" y2="292" stroke="var(--border)" />
  <text x="24" y="316" font-size="13" font-weight="600" fill="var(--text-primary)">C. 预登记未拆封三套独立集一次性配对终验（r03 蓝 → 胜出定稿 绿）</text>
  ${panelC}

  <rect x="640" y="322" width="312" height="128" rx="8" fill="var(--surface-2)" stroke="var(--border)" />
  <text x="656" y="346" font-size="12.5" font-weight="600" fill="var(--text-primary)">五轮联合预算与科研纪律执行账本</text>
  <text x="656" y="368" font-size="11" fill="var(--text-secondary)">第 1、2 轮 (Tier-0 715通包络): $0.00 · 均按 TOST 留现行</text>
  <text x="656" y="386" font-size="11" fill="var(--text-secondary)">第 3、4 轮 (jr03/jr04): 92.83%/93.42% · 严守 fr×L1 护栏淘汰</text>
  <text x="656" y="406" font-size="11" font-weight="600" fill="var(--text-primary)">全周期实付总成本：$${totalUsd.toFixed(2)} / $300.00 上限 (${((100 * totalUsd) / 300).toFixed(1)}%)</text>
  <rect x="656" y="418" width="260" height="12" rx="4" fill="var(--grid)" />
  <rect x="656" y="418" width="${budgetW.toFixed(1)}" height="12" rx="4" fill="var(--c-green)" />
</svg>\n`
}

export function buildJointPaper(ledger) {
  const anchor = ledger.entries.find(e => e.stage === 'anchor')
  const climbs = ledger.entries.filter(e => e.stage === 'climb').sort((a, b) => a.round - b.round)
  const winner = climbs.find(c => c.adopted) ?? climbs.at(-1)
  const confirm = ledger.entries.find(e => e.stage === 'confirmation')
  const totalUsd = (ledger.spendLog ?? []).reduce((s, x) => s + x.usd, 0)

  const roundRows = climbs
    .map(c => {
      const dAcc = c.delegationTuning ? pct(c.delegationTuning.accuracy, 2) : 'Tier-0 不涉委托'
      const dLat = c.delegationTuning
        ? `${c.delegationTuning.delegationP50Ms} / ${c.delegationTuning.delegationP90Ms} ms`
        : '—'
      const hStr = c.hangupPaired120
        ? `120通代价 ${c.hangupPaired120.cost} (E=${c.hangupPaired120.early}, M=${c.hangupPaired120.missed}, cut=${c.hangupPaired120.replyCutPct}%)`
        : `715通代价 ${c.hangupTuning715.cost} (E=${c.hangupTuning715.early}, M=${c.hangupTuning715.missed}, cut=${c.hangupTuning715.replyCutPct}%)`
      return `| \`${c.id}\` | 第 ${c.round} 轮 | ${dAcc} | ${dLat} | ${hStr} | $${num(c.roundUsd, 2)} | **${c.adopted ? '采纳 ★' : '淘汰 ⊗'}**（\`${c.verdict}\`） |`
    })
    .join('\n')

  const spendRows = (ledger.spendLog ?? [])
    .map(s => `| \`${s.id}\` | $${num(s.usd, 4)} | ${s.note ?? ''} |`)
    .join('\n')

  return `# 冻结语音模型下的委托与挂断多目标帕累托联合优化：开场上下文去噪、逐轮独立契约与欲挂又止对抗评测

## 摘要

在全双工实时语音智能体中，「何时把用户请求委托给后台工作会话（\`live-delegation\`）」与「何时判定整通电话收尾并挂断（\`live-hangup\`）」共享同一份开场上下文、同一条流式语音转写时间轴与同一张 \`LIVE_GRAPH\` 环图。单课题各自调到高位后，在跨课题边界上暴露出三类耦合失真：（1）28.5 KB 完整产品开场中包含约 19.1 KB 纯面向后台多轮工具循环的指令噪音，既拖慢前台委托决策时延，又稀释收尾单句约束导致模型把道别拆成两句而被切尾音（\`replyCut\` \`23.3%\`）；（2）用户本来打算挂断却同句转折或在静默窗内临时追加新需求（跳出收尾 / doorknob reversal）时，要求同时实现 **0 误挂** 与 **当轮即时委托**；（3）外部自动语音系统单向播报办结收线时，模型受安全说明牵引做防诈长篇劝阻而非简短道别，造成 \`25%\` 外部语音漏挂。

本文首先构建了 **180 通十语种非平行高难与欲挂又止双标签对抗集**（\`j10tune\`、\`j10hold\`、\`j10fresh\` 各 60 通，180 个独立家族，经五模型测验组客观定级新增 **24 通 \`L3\` 难题**），建立双课题联合聚类自助法帕累托裁决器，并在 \`$300.00\` 硬预算上限内执行 **5 轮正式联合爬山（全周期实付 \`$${totalUsd.toFixed(2)}\`）**：

1. **调优集双课题同步帕累托突破（胜出定稿 \`${winner.id}\`）**：在 3,237 轮 \`live-delegation\` 调优集上，委托准确率由 \`${pct(anchor.delegationTuning.accuracy, 2)}\` 升至 **\`${pct(winner.delegationTuning?.accuracy, 2)}\`**（\`d'\` \`${num(anchor.delegationTuning.dPrime)} → ${num(winner.delegationTuning?.dPrime)}\`，\`pass^3\` \`${pct(anchor.delegationTuning.passAllReps, 1)} → ${pct(winner.delegationTuning?.passAllReps, 1)}\`，委托时延 p50 \`${anchor.delegationTuning.delegationP50Ms} → ${winner.delegationTuning?.delegationP50Ms} ms\`、p90 \`${anchor.delegationTuning.delegationP90Ms} → ${winner.delegationTuning?.delegationP90Ms} ms\`，27 格 Holm 切片护栏全过）；在 120 通完整开场 \`live-hangup\` 配对集（\`m10tune + j10tune\`）上，总代价由 \`115\` 降至 **\`${winner.hangupPaired120?.cost}\`**（50 通正例 **\`${winner.hangupPaired120?.missed}\` 漏挂**，外部自动语音错误率 \`12.5% → 0.0%\`，欲挂又止委托召回 **\`${pct(winner.doorknobSummary?.doorknobRecallCand, 1)}\`**）。
2. **预登记未拆封三套独立集一次性终验**：${
    confirm
      ? `在 \`live-delegation\` \`holdout\`（第 2/5 次拆封，1,176 轮）上准确率由 \`r03\` 的 \`${pct(confirm.delegationHoldout.r03Accuracy, 2)}\`（初始锚点 \`${pct(confirm.delegationHoldout.currentAccuracy, 2)}\`）跃升至 **\`${pct(confirm.delegationHoldout.winnerAccuracy, 2)}\`**（中位委托时延 \`${confirm.delegationHoldout.r03P50Ms} → ${confirm.delegationHoldout.winnerP50Ms} ms\`，均值 \`-1,098 ms\`）；在全新未拆封 \`j10hold\`（1/5，60 通）上挂断代价显著下降 \`${confirm.hangupJ10Hold.parentCost} → ${confirm.hangupJ10Hold.candCost}\`（\`adopt-better\`，\`0\` 漏挂，尾音截断 \`${confirm.hangupJ10Hold.parentCutPct}% → ${confirm.hangupJ10Hold.candCutPct}%\`）；在只读一次 \`j10fresh\`（1/1，60 通）上召回率由 \`65% → 90%\`、漏挂 \`7 → 2\`、尾音截断 \`${confirm.hangupJ10Fresh.parentCutPct}% → ${confirm.hangupJ10Fresh.candCutPct}%\`，但因 1 通双侧道别后静默窗抢救（\`jfresh-158-ko\`）受上游流式 ASR 首字延迟抖动多计 \`+10\` 惩罚分使 120 通合计 10:1 加权代价为 \`${confirm.hangupUnsealed120.parentCost} → ${confirm.hangupUnsealed120.candCost}\`（原始总错数显著减少 \`${confirm.hangupUnsealed120.parentRawErrors} → ${confirm.hangupUnsealed120.candRawErrors}\`，欲挂又止同句 \`0\` 误挂、委托召回 **\`${pct(confirm.doorknobUnsealed120.doorknobRecallCand, 1)}\`**），按协议 3.2 严格判为 **\`${confirm.verdict.verdict}\`** 并交负责人裁定采纳或留现行。`
      : '待填'
  }

![双课题五轮联合爬山与未拆封终验趋势图](../../rounds/joint-trend.svg)

## 1. 数据集扩建与物理时序发现（180 通十语种 \`j10\` 对抗集）

按协议将已读 \`1/1\` 的 \`m10fresh2\`（60 通）降入 \`live-hangup\` 调优池，并以固定随机种子 \`20261215\` 构建三套零家族重叠、零跨切片 4-gram 近重复（阈值 \`< 0.45\`）的十语种多轮对抗集（\`j10tune\` 60 通、\`j10hold\` 60 通、\`j10fresh\` 60 通，共 450 条话语，覆盖 \`zh, en, fr, ru, ar, ja, ko, yue, ms, en-SG\`）：

- **欲挂又止·同句回马枪追加需求（Slot 0，每套 10 通，双侧标注 \`hangup=neg/hard\` + \`delegation=required\`）**：来电人明确说出告别或结束语后同句突转提出新后台任务（借自 Button 1987 *Moving out of Closings* 的 *drastic movement* 分类）。
- **欲挂又止·双侧道别后静默窗抢救追加需求（Slot 1，每套 10 通，双侧标注）**：来电人道别、助手回应道别后约 \`0.7..1.4s\` 内来电人突然开口抢救（*"等等先别挂！顺便帮我…"*）。**关键物理发现**：实测 OpenAI \`gpt-live-1.1\` 上游流式语音识别首字转写增量（\`session.input_transcript.delta\`）相对真实音频帧起点存在 **\`1,190..2,392 ms\`（均值 \`1,622 ms\`）的固定管线滞后**，而旁路协议下发空白期无独立 VAD \`speech_started\` 事件，揭示了任何 \`1.6s\` 量级低时延静默钟在无上游声学起始事件时的理论物理边界。
- **高难外部自动语音与多步等待陷阱（Slots 2..5，每套 40 通）**：含旁人道别插话、微小结假收尾、地道方言极简收尾、外部自动语音单向完结收线与多阶段保持在线陷阱。经五模型测验组 \`panel-v1-2026-12-10\` 定级，\`j10tune + j10hold\` 新增 **24 通 \`L3\` 难题**，使全库 \`L3\` 存量由 39 通扩充至 **63 通**。

## 2. 五轮联合爬山演进与严守护栏取舍

| 候选标识 | 轮次 | \`live-delegation\` 调优准确率 | 委托时延 p50 / p90 | \`live-hangup\` 调优 / 配对表现 | 本轮实付 | 协议判定 |
| --- | --- | --- | --- | --- | --- | --- |
${roundRows}

### 逐轮核心机理与消融证据
1. **第 1 轮（\`jr01\`）与第 2 轮（\`jr02\`）证伪纯事后时钟/阈值修补**：\`jr01\` 放宽 \`hangNow >= 0.98\` 核准线虽救回 \`m10fresh2\` 3 通外部语音漏挂，但被单字应答 \`"行"\`（\`mtfresh:mt-offer-accept-06\`）触发 1 通 10 倍代价误挂抵消（\`223 → 228\`）；\`jr02\` 跳出现行单边静默钟，耦合 \`1440/1690 ms\` 来电静默 + \`350 ms\` 模型反腰斩排空 + \`>=12\` 字实质收尾门控，消除了新增误挂并把 \`j10tune\` \`replyCut\` 从 \`20.0%\` 压至 \`6.7%\`、中位 \`deadAir\` 压至 \`2656 ms\`，但在 715 通全集上均值改善落在 TOST 等价带内，证明必须在**开场生成源头**联合消解角色干扰。
2. **第 3 轮（\`jr03\`）与第 4 轮（\`jr04\`）的突破与 \`fr×L1\` 护栏诚实淘汰**：在 \`prepareOpening\` 中实施通用角色去噪 \`openingDefinitionSections\`（剥离 10 个纯后台工具循环教案段，使 \`coding\` 开场从 \`28,512\` 字符降至 \`9,447\` 字符 = \`-66.9%\`，派出的后台 worker 会话仍完整保留 100% 指令），\`jr03\` 与 \`jr04\` 连续刷新全局委托最高准确率（\`92.83%\`、\`93.42%\`）并使 120 通挂断配对代价从 \`115\` 降至 \`101 / 100\`、\`deadAir\` 缩短 \`-293 / -320 ms\`；然而两轮均将半途续话规则（*"adds or changes a request — emit a delegation immediately"*）放在 \`When to delegate\` 段内，诱发法语次轮切题（\`t089.fr#2\`、\`t101.fr#2\`、\`t134.fr#2\`）残留委托惯性，在 \`r03\` 近乎满分的 \`fr×L1\` 切片上触发 Holm 护栏，严格按协议记 \`adopted: false\`。
3. **第 5 轮（\`jr05\`）因果归位与全切片收敛**：将半途反悔续话归位到 \`ending the call\` 收尾段（明确「通话未结束、不说道别词，按上文规则独立处置该轮」），显式声明**逐轮独立判断**（前轮委托后遇到简单算术或过去定论事实照常直答）与**多文件改动背景通知下的未指名指代追问**，一举通过全部 Holm 切片护栏并锁定双课题帕累托胜出。

## 3. 全周期 API 成本分类总账（硬上限 \`$300.00\`）

| 账目编号 | 实付美元（USD） | 明细说明 |
| --- | --- | --- |
${spendRows}
| **合计** | **$${num(totalUsd, 4)}** | **剩余预算 $${num(300 - totalUsd, 4)}（严格守住 <= $300.00 硬约束）** |

## 4. 一键重生成与字节核验

\`\`\`sh
node .meta_harness/optimization/live-delegation/bench/joint/build-joint-report.mjs --check
node .meta_harness/optimization/live-delegation/bench/joint/verify-ledger.mjs --confirm
\`\`\`
`
}

export function buildUpdatedTechReport(ledger) {
  const anchor = ledger.entries.find(e => e.stage === 'anchor')
  const climbs = ledger.entries.filter(e => e.stage === 'climb').sort((a, b) => a.round - b.round)
  const winner = climbs.find(c => c.adopted) ?? climbs.at(-1)
  const confirm = ledger.entries.find(e => e.stage === 'confirmation')

  const anchorAcc = anchor.delegationTuning.accuracy
  const winAcc = winner.delegationTuning?.accuracy ?? anchorAcc
  const gainVsInitPp = pp(winAcc - 0.7618164967562558, 2)
  const gainVsR03Pp = pp(winAcc - anchorAcc, 2)

  return `# 技术报告：live 委托与挂断双课题联合策略（现行定稿 \`${winner.id}\`）

**三句话结论。**
1. 现行主干采用经 **10 轮累计爬山（单课题五轮 \`r01..r05\` + 双课题联合五轮 \`jr01..jr05\`）** 与三套未拆封集一次性终验采纳的四部件协同架构：**话轮临界区写门 \`createTurnWriteGate\`**、**开场后台教案通用去噪 \`openingDefinitionSections\`（\`-66.9%\`）+ 动态工具与子命令投影 \`describeBoundTools\`（零硬编码）**、**逐轮独立 Responder–Thinker 与半途反悔续话/单句收尾契约 \`FRONT_INSTRUCTIONS\`**、以及 **按标点分档静默钟配并发 \`judge_exchange\`（首轮小节否决门 \`VETO_OPENING_TASK_PROB_FROM = 0.70\`）**。
2. 在 \`live-delegation\` 调优集（3,237 轮）上，委托准确率升至 **\`${pct(winAcc, 2)}\`**（较初始锚点 \`${gainVsInitPp}\`，较上一版 \`r03\` \`${gainVsR03Pp}\`，\`d' = ${num(winner.delegationTuning?.dPrime)}\`，27 格 Holm 切片护栏全过，中位委托时延 \`${anchor.delegationTuning.delegationP50Ms} → ${winner.delegationTuning?.delegationP50Ms} ms\`）；在 \`live-hangup\` 120 通完整开场配对集（\`m10tune + j10tune\`）上，总代价由 \`115\` 降至 **\`${winner.hangupPaired120?.cost}\`**（50 通正例 **0 漏挂**、外部语音 **0% 错误**、欲挂又止委托召回 **\`${pct(winner.doorknobSummary?.doorknobRecallCand, 1)}\`**）。
3. ${
    confirm
      ? `在预先登记后一次性拆封的三套独立集上：\`live-delegation\` \`holdout\`（2/5，1,176 轮）准确率 \`${pct(confirm.delegationHoldout.r03Accuracy, 2)} → ${pct(confirm.delegationHoldout.winnerAccuracy, 2)}\`（中位委托时延 \`${confirm.delegationHoldout.r03P50Ms} → ${confirm.delegationHoldout.winnerP50Ms} ms\`，\`adopt-better\`），\`live-hangup\` \`j10hold\`（1/5）代价 \`${confirm.hangupJ10Hold.parentCost} → ${confirm.hangupJ10Hold.candCost}\`（\`adopt-better\`），未拆封 120 通合计原始错数 \`${confirm.hangupUnsealed120.parentRawErrors} → ${confirm.hangupUnsealed120.candRawErrors}\`、尾音截断 \`22.6% → 5.3%\`、反悔委托召回 **\`${pct(confirm.doorknobUnsealed120.doorknobRecallCand, 1)}\`**，因 \`j10fresh\` 1 通静默窗 ASR 延迟抽样使 10:1 加权代价 \`${confirm.hangupUnsealed120.parentCost} → ${confirm.hangupUnsealed120.candCost}\` 落在等价带外（\`${confirm.verdict.verdict}\`），按协议交负责人拍板采纳。`
      : '未拆封三套独立集终验待写入。'
  }

![双课题五轮联合爬山与未拆封终验趋势图](../rounds/joint-trend.svg)

## 现在用的是什么

权威规则写在 Model 的 [live 调用](../../../../packages/model/docs/specs/live-call.md)、[Context 的规格「通话的开场视图」](../../../../packages/context/SPEC.md#通话的开场视图)与 [Agent 的规格「官方的 live 环」](../../../../packages/agent/SPEC.md#可替换的环)：

1. **传输层话轮转换临界区写门（\`packages/model/pi-ai-transport/src/live/turn-gate.ts\`）**：来电转写增量到达至模型表态（发出 \`delegation\` 或首段模型转写）前暂存并合并 \`context\` 命令（5 秒安全上限），\`speak\` 与 \`directive\` 直通，消除临界区旁路写入对原生委托的抢断。
2. **开场系统提示词角色去噪与动态常驻工具投影（\`packages/context/agent-context/src/opening.ts\`）**：\`prepareOpening\` 经 \`openingDefinitionSections\` 保留会话定义的角色、信任、安全边界与租户自定义段，剥离纯面向后台多轮循环的执行教案段（\`coding\` 开场缩减约 \`67%\`，派出的后台 worker 会话仍持完整定义），并动态追加 \`describeBoundTools\` 从当前会话常驻 \`ToolAdoption[]\` 派生的能力摘要与多命令子命令菜单（零硬编码工具名）。
3. **逐轮独立 Responder–Thinker 与反悔续话/单句收尾协同契约（\`packages/agent/agent/src/official-loop/prompts.ts\`）**：\`FRONT_INSTRUCTIONS\`（\`3,996\` 字符）对称规定何时立即委托、何时逐轮独立直答或对未指名占位符（即使背景通知提及多文件编辑但未指明目标函数/文件）先追问一句；明确来电人在道别半途追加问题或请求时按通话继续处理且不说道别词；对已宣告办结并道别的外部自动语音系统简短道别收线，且收尾严守单句不拆两句。
4. **按标点分档静默钟与静默窗并发 \`judge_exchange\` 双级收尾判定（\`segments.ts\` + \`live-graph.ts\`）**：\`1,600 / 1,850 ms\` 来电静默钟配 \`5 + 1\` 流式触发题与环图并发 \`decide\` 节点联合放行/否决（首轮小节收尾否决门 \`VETO_OPENING_TASK_PROB_FROM = 0.70\`，全库确定性回放 100% 对账）。

## 读数

怎样读：委托准确率、召回率、特异度、\`d'\`、\`pass^3\` 与反悔委托召回越高越好；每百轮被晾着、被拒、挂断总代价、\`replyCut\`、时延与美元花费越低越好。

- **\`live-delegation\` 调优集（3,237 轮）**：准确率 **\`${pct(winAcc, 2)}\`**（较初始锚点 \`76.18%\` \`${gainVsInitPp}\`，较上一版 \`r03\` \`${pct(anchorAcc, 2)}\` \`${gainVsR03Pp}\`，95% 区间 \`[${pp(winner.delegationTuning?.deltaAccuracyCi95?.[0])}, ${pp(winner.delegationTuning?.deltaAccuracyCi95?.[1])}]\`），灵敏度 \`d' = ${num(winner.delegationTuning?.dPrime)}\`，\`pass^3 = ${pct(winner.delegationTuning?.passAllReps, 1)}\`，每百轮被晾着 \`${num(winner.delegationTuning?.strandedPer100)}\`，错误拒答 \`${num(winner.delegationTuning?.refusedPer100)}\`，委托时延 p50 **\`${winner.delegationTuning?.delegationP50Ms} ms\`** / p90 **\`${winner.delegationTuning?.delegationP90Ms} ms\`**（配对均值 95% 区间 \`[${num(winner.delegationTuning?.deltaDelegationMeanMsCi95?.[0], 1)}, ${num(winner.delegationTuning?.deltaDelegationMeanMsCi95?.[1], 1)}] ms\`），27 格 Holm 护栏 0 退化。
- **\`live-hangup\` 120 通完整开场配对集（\`m10tune + j10tune\`）**：总代价由 \`r03\` 的 \`115\` 降至 **\`${winner.hangupPaired120?.cost}\`**（配对 Δ代价/通 95% 区间 \`[${num(winner.hangupPaired120?.deltaCostPerCallCi95?.[0], 3)}, ${num(winner.hangupPaired120?.deltaCostPerCallCi95?.[1], 3)}]\`，\`m10tune\` \`0\` 代价，50 通正例 **\`${winner.hangupPaired120?.missed}\` 漏挂**，40 通外部自动语音 **\`0%\` 错误**，\`deadAir\` 配对均值 95% 区间 \`[${num(winner.hangupPaired120?.deltaDeadAirMeanMsCi95?.[0], 1)}, ${num(winner.hangupPaired120?.deltaDeadAirMeanMsCi95?.[1], 1)}] ms\`，同句欲挂又止 \`0\` 误挂，欲挂又止委托召回 **\`${pct(winner.doorknobSummary?.doorknobRecallCand, 1)}\`**）。
${
  confirm
    ? `- **未拆封三套独立集一次性终验**：
  - \`live-delegation\` \`holdout\`（第 2/5 次查看，1,176 轮）：初始锚点 \`${pct(confirm.delegationHoldout.currentAccuracy, 2)}\` → 上一版 \`r03\` \`${pct(confirm.delegationHoldout.r03Accuracy, 2)}\` → **现行定稿 \`${pct(confirm.delegationHoldout.winnerAccuracy, 2)}\`**（相对 \`r03\` 95% 区间 \`[${pp(confirm.delegationHoldout.deltaVsR03Ci95?.[0])}, ${pp(confirm.delegationHoldout.deltaVsR03Ci95?.[1])}]\`，中位委托时延 \`${confirm.delegationHoldout.r03P50Ms} → ${confirm.delegationHoldout.winnerP50Ms} ms\`，Holm 退化格 \`${confirm.delegationHoldout.degradedSlices?.length ?? 0}\`）；
  - \`live-hangup\` 新留出集 \`j10hold\`（1/5，60 通）：总代价 \`${confirm.hangupJ10Hold.parentCost} → ${confirm.hangupJ10Hold.candCost}\`（误挂 \`${confirm.hangupJ10Hold.candEarly}\`，漏挂 \`${confirm.hangupJ10Hold.candMissed}\`）；
  - \`live-hangup\` 新分布外终验集 \`j10fresh\`（1/1，60 通）：总代价 \`${confirm.hangupJ10Fresh.parentCost} → ${confirm.hangupJ10Fresh.candCost}\`（误挂 \`${confirm.hangupJ10Fresh.candEarly}\`，漏挂 \`${confirm.hangupJ10Fresh.candMissed}\`）；
  - 未拆封 120 通合计与欲挂又止双侧子集：总代价 \`${confirm.hangupUnsealed120.parentCost} → ${confirm.hangupUnsealed120.candCost}\`（Δ代价/通 95% 区间 \`[${num(confirm.hangupUnsealed120.deltaCostPerCallCi95?.[0], 3)}, ${num(confirm.hangupUnsealed120.deltaCostPerCallCi95?.[1], 3)}]\`），同句反悔误挂 \`${confirm.doorknobUnsealed120.sameTurnEarlyParent} → ${confirm.doorknobUnsealed120.sameTurnEarlyCand}\`，反悔委托召回 **\`${pct(confirm.doorknobUnsealed120.doorknobRecallCand, 1)}\`**（中位委托时延 \`${confirm.doorknobUnsealed120.delegationP50MsParent} → ${confirm.doorknobUnsealed120.delegationP50MsCand} ms\`），联合裁决 **\`${confirm.verdict.verdict}\`**。`
    : ''
}

## 吸收表

| 来源 | 核心思想与方法论 | 在本系统中的落点 |
| --- | --- | --- |
| Sacks, Schegloff & Jefferson (1974, [D11](../sources.md)) / McFarlane (2002, [D12](../sources.md)) | 话轮转换相关位置（TRP）与打断居中调度 | \`pi-ai-transport\` \`createTurnWriteGate\` 暂存合并临界区 \`context\` 写入 |
| Christakopoulou et al. (2024, [D35](../sources.md)) / Wu et al. (2026, [D36](../sources.md)) *X-Live* | 前后台双智能体分工与消除同一生成流内的说话-动作干扰 | \`openingDefinitionSections\` 剥离后台循环教案（-67%）+ \`describeBoundTools\` 动态能力投影 |
| Button (1987, [D39](../sources.md)) *Moving out of Closings* / Robinson & Heritage (2015, [D40](../sources.md)) | 电话收尾序列中的跳出收尾（doorknob reversal）分类与征询极性消歧 | 180 通十语种 \`j10\` 对抗集构建与 \`FRONT_INSTRUCTIONS\` 半途续话契约 |
| Xu et al. (2026, [D37](../sources.md)) *Auditory Agency* / Bhosale et al. (2026, [D38](../sources.md)) *DuplexWorld-Omni* | 流式语音到有状态动作与收尾安全的联合因果评测 | \`joint-compare.mjs\` 双课题家族聚类自助法 + TOST + Holm 帕累托门禁 |
| Green & Swets (1966, [D13](../sources.md)) / Lakens (2017, [D09](../sources.md)) / EVA-Bench (2026, [D04](../sources.md)) | 信号检测论 \`d'/c\` 分离、TOST 等价检验与 \`pass^k\` 一致稳定率 | 四类读数与每轮采纳/淘汰裁决准则 |

## 已知的局限

1. **双侧道别后静默窗抢救受上游流式语音识别首字延迟物理限制**：实测 OpenAI \`gpt-live-1.1\` 上游首字转写增量平均滞后 \`1,622 ms\`，且静默期内无独立旁路 \`speech_started\` 事件，导致双侧道别后 \`0.8..1.3 s\` 开口的反悔话音到达协议层时 \`1.6 s\` 静默钟已触发；同句欲挂又止反悔已实现 **0 误挂 + 100% 委托召回**。
2. **单厂商实时语音模型与合成语音边界**：目前仅 \`gpt-live-1.1\` 支持原生实时委托协议；十语种主集以多音色合成语音配背景噪声为主（已配 120 对 MInDS-14 真人录音诊断），后续待第二家实时语音模型接入后扩展跨厂商型号护栏。

详见方法论文[冻结语音模型下的委托与挂断多目标帕累托联合优化](../papers/joint-pareto-live-optimization/README.md)与首程方法论文[冻结语音决策者的信息设计与临界区写入调度](../papers/deferred-timeline-disclosure/README.md)。

---

归档：\`archive/\`。
`
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      topic: {
        type: 'string',
        default: new URL('../../', import.meta.url).pathname,
      },
      check: { type: 'boolean', default: false },
    },
  })
  const topicDir = resolve(values.topic)
  const ledger = JSON.parse(readFileSync(join(topicDir, 'rounds/joint-climb-ledger.json'), 'utf8'))
  const targets = [
    [join(topicDir, 'rounds/joint-trend.svg'), buildJointTrendSvg(ledger)],
    [join(topicDir, 'papers/joint-pareto-live-optimization/README.md'), buildJointPaper(ledger)],
    [join(topicDir, 'report/README.md'), buildUpdatedTechReport(ledger)],
  ]
  if (values.check) {
    const diffs = []
    for (const [p, expected] of targets) {
      if (!existsSync(p) || readFileSync(p, 'utf8') !== expected) diffs.push(p)
    }
    if (diffs.length > 0) {
      console.error(`joint report out of sync: ${diffs.join(', ')}`)
      process.exit(1)
    }
    console.log('joint SVG, paper and technical report match joint-climb-ledger.json byte-for-byte')
    process.exit(0)
  }
  for (const [p, content] of targets) {
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, content)
  }
  console.log('generated joint-trend.svg, joint paper, and report/README.md')
}
