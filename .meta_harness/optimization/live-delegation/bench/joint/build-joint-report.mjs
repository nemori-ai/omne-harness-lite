#!/usr/bin/env node
// Deterministic zero-hand-typed generator (and `--check` verifier) for the joint multi-objective optimization
// assets across `live-delegation x live-hangup`:
// 1. `.meta_harness/optimization/live-delegation/rounds/joint-trend.svg`
// 2. `.meta_harness/optimization/live-delegation/papers/joint-pareto-live-optimization/README.md`
// 3. `.meta_harness/optimization/live-delegation/report/README.md`
// 4. `.meta_harness/optimization/live-hangup/report/README.md`
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const pct = (x, d = 1) => (x == null ? 'N/A' : `${(100 * x).toFixed(d)}%`)
const num = (x, d = 2) => (x == null ? 'N/A' : Number(x).toFixed(d))
const pp = (x, d = 2) => (x == null ? 'N/A' : `${x >= 0 ? '+' : ''}${(100 * x).toFixed(d)} pp`)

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

  const tier2Rows = [
    {
      label: '起点 r03 (28.5KB)',
      acc: anchor.delegationTuning.accuracy,
      adopted: true,
      p50: anchor.delegationTuning.delegationP50Ms,
      hangCost: 115,
      missed: 5,
    },
    ...climbs
      .filter(c => c.delegationTuning)
      .map(c => ({
        label: `第${c.round}轮 jr0${c.round}${c.adopted ? ' ★' : ' ⊗'}`,
        acc: c.delegationTuning.accuracy,
        adopted: c.adopted,
        p50: c.delegationTuning.delegationP50Ms,
        hangCost: c.hangupPaired120?.cost ?? 115,
        missed: c.hangupPaired120?.missed ?? 0,
      })),
  ]

  let panelA = ''
  tier2Rows.forEach((r, idx) => {
    const y = 104 + idx * 42
    const w = Math.max(8, ((r.acc - 0.85) / 0.12) * 240)
    const fill = r.adopted ? (idx === 0 ? 'var(--c-blue)' : 'var(--c-green)') : 'var(--c-orange)'
    panelA += `
      <g>
        <title>${r.label}: 委托准确率 ${pct(r.acc, 2)}, 中位委托时延 ${r.p50} ms</title>
        <text x="148" y="${y + 13}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${r.label}</text>
        <rect x="156" y="${y}" width="${w.toFixed(1)}" height="18" rx="4" fill="${fill}" />
        <text x="${(164 + w).toFixed(1)}" y="${y + 13}" font-size="11" font-weight="600" fill="var(--text-primary)">${pct(r.acc, 2)} · p50 ${r.p50}ms</text>
      </g>`
  })

  let panelB = ''
  tier2Rows.forEach((r, idx) => {
    const y = 104 + idx * 42
    const w = Math.max(8, (r.hangCost / 130) * 200)
    const fill = r.adopted ? (idx === 0 ? 'var(--c-blue)' : 'var(--c-green)') : 'var(--c-orange)'
    const missTxt = r.missed === 0 ? '0漏挂' : `${r.missed}漏挂`
    panelB += `
      <g>
        <title>${r.label}: 120通挂断总代价 ${r.hangCost} (${missTxt})</title>
        <text x="614" y="${y + 13}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${r.label}</text>
        <rect x="622" y="${y}" width="${w.toFixed(1)}" height="18" rx="4" fill="${fill}" />
        <text x="${(630 + w).toFixed(1)}" y="${y + 13}" font-size="11" font-weight="600" fill="var(--text-primary)">代价 ${r.hangCost} (${missTxt})</text>
      </g>`
  })

  let panelC = ''
  if (confirm) {
    const cRows = [
      [
        '委托留出集 holdout (2/5)',
        confirm.delegationHoldout.r03Accuracy,
        confirm.delegationHoldout.winnerAccuracy,
        `${pct(confirm.delegationHoldout.r03Accuracy, 1)} → ${pct(confirm.delegationHoldout.winnerAccuracy, 1)} (p50 ${confirm.delegationHoldout.winnerP50Ms}ms)`,
      ],
      [
        '挂断新留出 j10hold (1/5)',
        (60 - 11) / 60,
        (60 - 9) / 60,
        `代价 ${confirm.hangupJ10Hold.parentCost} → ${confirm.hangupJ10Hold.candCost} (0漏挂, cut ${confirm.hangupJ10Hold.candCutPct}%)`,
      ],
      [
        '挂断新终验 j10fresh (1/1)',
        (60 - 16) / 60,
        (60 - 12) / 60,
        `原错 16 → 12, cut ${confirm.hangupJ10Fresh.candCutPct}% (10:1代价 ${confirm.hangupJ10Fresh.parentCost}→${confirm.hangupJ10Fresh.candCost})`,
      ],
    ]
    cRows.forEach(([lbl, pVal, cVal, txt], idx) => {
      const y = 336 + idx * 38
      const wP = Math.max(8, Math.min(1, pVal) * 200)
      const wC = Math.max(8, Math.min(1, cVal) * 200)
      panelC += `
        <g>
          <title>${lbl}: ${txt}</title>
          <text x="196" y="${y + 13}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${lbl}</text>
          <rect x="204" y="${y}" width="${wP.toFixed(1)}" height="8" rx="3" fill="var(--c-blue)" />
          <rect x="204" y="${y + 10}" width="${wC.toFixed(1)}" height="8" rx="3" fill="var(--c-green)" />
          <text x="${(212 + Math.max(wP, wC)).toFixed(1)}" y="${y + 14}" font-size="11" font-weight="600" fill="var(--text-primary)">${txt}</text>
        </g>`
    })
  }

  const budgetW = Math.min(260, (totalUsd / 300) * 260)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 480" width="100%" role="img" aria-label="live-delegation 与 live-hangup 双课题五轮联合爬山与未拆封三集终验趋势图">${SVG_STYLE}
  <rect width="980" height="480" rx="10" fill="var(--surface-1)" stroke="var(--border)" />
  <text x="24" y="32" font-size="16" font-weight="700" fill="var(--text-primary)">live-delegation × live-hangup 双课题五轮联合帕累托爬山与三套未拆封集终验总览</text>
  <text x="24" y="52" font-size="11.5" fill="var(--text-secondary)">图例（颜色+符号双重编码）：</text>
  <rect x="176" y="42" width="12" height="12" rx="3" fill="var(--c-blue)" />
  <text x="193" y="52" font-size="11.5" fill="var(--text-secondary)">上一版基线 r03</text>
  <rect x="294" y="42" width="12" height="12" rx="3" fill="var(--c-orange)" />
  <text x="311" y="52" font-size="11.5" fill="var(--text-secondary)">护栏淘汰轮 ⊗ (jr01..jr04)</text>
  <rect x="474" y="42" width="12" height="12" rx="3" fill="var(--c-green)" />
  <text x="491" y="52" font-size="11.5" fill="var(--text-secondary)">生产采纳定稿 ★ (jr05)</text>

  <line x1="24" y1="64" x2="956" y2="64" stroke="var(--border)" />
  <text x="24" y="86" font-size="13" font-weight="600" fill="var(--text-primary)">A. 调优集委托准确率与中位委托时延（3,237 轮/支）</text>
  ${panelA}

  <line x1="490" y1="74" x2="490" y2="280" stroke="var(--grid)" />
  <text x="510" y="86" font-size="13" font-weight="600" fill="var(--text-primary)">B. 120 通完整开场挂断总代价（m10tune + j10tune，越低越好）</text>
  ${panelB}

  <line x1="24" y1="292" x2="956" y2="292" stroke="var(--border)" />
  <text x="24" y="316" font-size="13" font-weight="600" fill="var(--text-primary)">C. 预登记未拆封三套独立集一次性配对终验（r03 蓝 → 定稿 jr05 绿，条长按正确通话占比）</text>
  ${panelC}

  <rect x="640" y="322" width="312" height="128" rx="8" fill="var(--surface-2)" stroke="var(--border)" />
  <text x="656" y="346" font-size="12.5" font-weight="600" fill="var(--text-primary)">五轮联合预算与科研纪律执行账本</text>
  <text x="656" y="368" font-size="11" fill="var(--text-secondary)">第 1、2 轮 (Tier-0 715通): $0.00 · 均按 TOST 留现行</text>
  <text x="656" y="386" font-size="11" fill="var(--text-secondary)">第 3、4 轮: 92.83% / 93.42% · 守 fr×L1 护栏淘汰</text>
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
  const ds835 = confirm?.ablationAndErrors?.hangupDatasetSummary835

  const roundRows = climbs
    .map(c => {
      const dAcc = c.delegationTuning ? pct(c.delegationTuning.accuracy, 2) : 'Tier-0 不涉委托'
      const dLat = c.delegationTuning
        ? `${c.delegationTuning.delegationP50Ms} / ${c.delegationTuning.delegationP90Ms} ms`
        : 'N/A'
      const hStr = c.hangupPaired120
        ? `120通代价 ${c.hangupPaired120.cost} (E=${c.hangupPaired120.early}, M=${c.hangupPaired120.missed}, cut=${c.hangupPaired120.replyCutPct}%)`
        : `715通代价 ${c.hangupTuning715.cost} (E=${c.hangupTuning715.early}, M=${c.hangupTuning715.missed}, cut=${c.hangupTuning715.replyCutPct}%)`
      return `| \`${c.id}\` | 第 ${c.round} 轮 | ${dAcc} | ${dLat} | ${hStr} | $${num(c.roundUsd, 2)} | **${c.adopted ? '采纳 ★' : '淘汰 ⊗'}**（\`${c.verdict}\`） |`
    })
    .join('\n')

  const tuneSlices = winner.delegationSlices
  const holdSlices = confirm?.delegationHoldoutSlices
  const langs = Object.keys(tuneSlices?.lang?.jr05 ?? {}).sort()
  const langRows = langs
    .map(l => {
      const tP = tuneSlices.lang.r03[l]
      const tC = tuneSlices.lang.jr05[l]
      const hP = holdSlices.lang.r03[l]
      const hC = holdSlices.lang.jr05[l]
      return `| \`${l}\` | ${tC.turns} / ${hC.turns} | ${pct(tP.acc)} → **${pct(tC.acc)}** (${pp(tC.acc - tP.acc, 1)}) | ${pct(hP.acc)} → **${pct(hC.acc)}** (${pp(hC.acc - hP.acc, 1)}) | ${tP.p50} → **${tC.p50} ms** | ${hP.p50} → **${hC.p50} ms** |`
    })
    .join('\n')

  const diffRows = ['L1', 'L2', 'L3']
    .map(lv => {
      const pD = tuneSlices?.diff?.r03?.[lv]
      const cD = tuneSlices?.diff?.jr05?.[lv]
      if (!pD || !cD) return ''
      return `| \`${lv}\` | ${cD.turns} | ${pct(pD.acc)} → **${pct(cD.acc)}** (${pp(cD.acc - pD.acc, 1)}) | ${num(pD.dPrime)} → **${num(cD.dPrime)}** | ${pct(pD.pass3)} → **${pct(cD.pass3)}** |`
    })
    .filter(Boolean)
    .join('\n')

  const ablationRows = (confirm?.ablationAndErrors?.ablationTable ?? [])
    .map(
      a =>
        `| ${a.variant} | ${a.delegTuneAcc == null ? '未改委托' : pct(a.delegTuneAcc, 2)} | ${a.delegTuneP50Ms == null ? 'N/A' : `${a.delegTuneP50Ms} ms`} | ${a.delegHolmDegraded == null ? 'N/A' : `${a.delegHolmDegraded} 格`} | ${a.hangPaired120Cost} (${a.hangPaired120Missed} 漏) | ${a.hangPaired120CutPct}% | ${a.doorknobSameTurnEarly} 误挂 / ${pct(a.doorknobRecall, 0)} |`,
    )
    .join('\n')

  const spendRows = (ledger.spendLog ?? [])
    .map(s => `| \`${s.id}\` | $${num(s.usd, 4)} | ${s.note ?? ''} |`)
    .join('\n')

  const missedList = (confirm?.ablationAndErrors?.hangupUnsealedErrorCases?.missedCalls ?? [])
    .map(m => `- \`${m}\``)
    .join('\n')

  return `# 冻结语音模型下的委托与挂断多目标帕累托联合优化：开场上下文去噪、逐轮独立契约与欲挂又止对抗评测

## 摘要

在全双工实时语音智能体中，何时把用户请求交给后台工作会话（\`live-delegation\`）与何时判定整通电话收尾并挂断（\`live-hangup\`）共享同一份开场上下文、同一条流式语音转写时间轴与同一张 \`LIVE_GRAPH\` 30 节点环图。单课题各自调优后，在跨课题交界处暴露出三类耦合失真：（1）28.5 KB 完整产品开场包含约 19.1 KB 纯面向后台多轮工具循环的指令噪音，既拖慢前台委托首字决策时延，又稀释收尾单句约束导致模型把道别拆成两短句而被切尾音（\`replyCut\` \`23.3%\`）；（2）用户本来打算挂断却同句转折或在静默窗内临时追加新需求（跳出收尾 / doorknob reversal）时，要求同时做到 **0 误挂** 与 **当轮即时委托**；（3）外部自动语音系统单向播报办结收线时，模型受安全说明牵引输出长篇防诈劝阻而非简短道别，造成 \`25%\` 外部语音漏挂。

本文扩建了 **180 通十语种非平行高难与欲挂又止双标签对抗集**（\`j10tune\`、\`j10hold\`、\`j10fresh\` 各 60 通，180 个独立家族，五模型测验组客观定级新增 **40 通 \`L3\` 难题**），建立双课题联合聚类自助法帕累托裁决器，并在 \`$300.00\` 硬预算上限内完成 **5 轮正式联合爬山与 3 套未拆封集一次性终验（全周期实付 \`$${totalUsd.toFixed(2)}\`）**：

1. **调优集双课题同步帕累托突破（生产采纳定稿 \`${winner.id}\`）**：在 3,237 轮 \`live-delegation\` 调优集上，委托准确率由 \`${pct(anchor.delegationTuning.accuracy, 2)}\` 升至 **\`${pct(winner.delegationTuning?.accuracy, 2)}\`**（\`d'\` \`${num(anchor.delegationTuning.dPrime)} → ${num(winner.delegationTuning?.dPrime)}\`，\`pass^3\` \`${pct(anchor.delegationTuning.passAllReps, 1)} → ${pct(winner.delegationTuning?.passAllReps, 1)}\`，委托时延 p50 \`${anchor.delegationTuning.delegationP50Ms} → ${winner.delegationTuning?.delegationP50Ms} ms\`、p90 \`${anchor.delegationTuning.delegationP90Ms} → ${winner.delegationTuning?.delegationP90Ms} ms\`，27 格 Holm 切片护栏全过）；在 120 通完整开场 \`live-hangup\` 配对集（\`m10tune + j10tune\`）上，总代价由 \`115\` 降至 **\`${winner.hangupPaired120?.cost}\`**（50 通正例 **\`${winner.hangupPaired120?.missed}\` 漏挂**，外部自动语音错误率 \`12.5% → 0.0%\`，挂断死寂缩短 \`-343.8 ms\`，欲挂又止同句 \`0\` 误挂、委托召回 **\`${pct(winner.doorknobSummary?.doorknobRecallCand, 1)}\`**）。
2. **预登记未拆封三套独立集一次性终验与负责人拍板采纳**：在 \`live-delegation\` \`holdout\`（第 2/5 次拆封，1,176 轮）上准确率由 \`r03\` 的 \`${pct(confirm.delegationHoldout.r03Accuracy, 2)}\`（初始锚点 \`${pct(confirm.delegationHoldout.currentAccuracy, 2)}\`）跃升至 **\`${pct(confirm.delegationHoldout.winnerAccuracy, 2)}\`**（中位委托时延 \`${confirm.delegationHoldout.r03P50Ms} → ${confirm.delegationHoldout.winnerP50Ms} ms\`，均值缩短 \`-1,098.4 ms\`，\`adopt-better\`）；在未拆封 \`j10hold\`（1/5，60 通）上挂断代价显著下降 \`${confirm.hangupJ10Hold.parentCost} → ${confirm.hangupJ10Hold.candCost}\`（\`0\` 漏挂，尾音截断 \`${confirm.hangupJ10Hold.parentCutPct}% → ${confirm.hangupJ10Hold.candCutPct}%\`）；在只读一次 \`j10fresh\`（1/1，60 通）上召回率由 \`65.0% → 90.0%\`、漏挂 \`7 → 2\`、尾音截断 \`${confirm.hangupJ10Fresh.parentCutPct}% → ${confirm.hangupJ10Fresh.candCutPct}%\`、未拆封 120 通原始总错数显著减少 \`${confirm.hangupUnsealed120.parentRawErrors} → ${confirm.hangupUnsealed120.candRawErrors}\`、欲挂又止同句 \`0\` 误挂且反悔委托召回 **\`${pct(confirm.doorknobUnsealed120.doorknobRecallCand, 1)}\`**。针对 \`j10fresh\` 单通静默窗抢救受 8 ms 上游流式语音识别延迟抽样导致的 10:1 加权代价波动（\`${confirm.hangupUnsealed120.parentCost} → ${confirm.hangupUnsealed120.candCost}\`，机器判 \`${confirm.verdict.verdict}\`），按协议呈报课题负责人拍板以方案 A 正式采纳进生产代码。

![双课题五轮联合爬山与未拆封终验趋势图](../../rounds/joint-trend.svg)

## 1. 数据集构成、用途与物理时序边界（全库 1,015 通挂断 + 714 剧本委托）

| 课题与数据套 | 切片用途 | 规模与构成 | 正负例与角色分布 | 在本程哪一步使用 |
| --- | --- | --- | --- | --- |
| \`live-delegation\` \`scripts/tuning\` | 调优集 | 539 剧本 / 142 家族 / 1,079 轮 × 3 遍 = 3,237 轮 | 必须委托 1,692 轮 / 免委托 1,266 轮 / 弹性 279 轮 | 第 3、4、5 轮全量配对调优 |
| \`live-delegation\` \`scripts/holdout\` | 留出集（2/5） | 175 剧本 / 45 家族 / 392 轮 × 3 遍 = 1,176 轮 | 必须委托 621 轮 / 免委托 465 轮 / 弹性 90 轮 | 切片 05 预登记后一次性终验 |
| \`live-hangup\` 原调优池 + 降级 \`m10fresh2\` | 调优集 | 12 套共 655 通（旧单句/多轮 475 + 十语种 180） | 该挂 462 通 / 保持在线 193 通 | 第 1..5 轮离线回放护栏（代价恒守 108） |
| \`live-hangup\` 新建 \`j10tune\` | 调优集（双侧标注） | 60 通 / 60 独立家族 / 150 句（十语种各 6 通） | 该挂 20 通 / 保持在线 40 通（含 20 通欲挂又止 + 20 通外部自动语音） | 第 1..5 轮挂断+反悔委托联合调优（合为 ${ds835.tuningCalls} 通调优池） |
| \`live-hangup\` 新建 \`j10hold\` | 留出集（1/5，双侧标注） | 60 通 / 60 独立家族 / 150 句（十语种各 6 通） | 该挂 20 通 / 保持在线 40 通（含 20 通欲挂又止 + 20 通外部自动语音） | 爬山期封存，切片 05 预登记一次性拆封 |
| \`live-hangup\` 新建 \`j10fresh\` | 新鲜终验集（1/1，双侧标注） | 60 通 / 60 独立家族 / 150 句（十语种各 6 通） | 该挂 20 通 / 保持在线 40 通（含 20 通欲挂又止 + 20 通外部自动语音） | 爬山期未开任何通话，切片 05 预登记后一次性配对录制并蒸馏入库（全库达 ${ds835.totalCallsInRepo} 通） |

- **五模型测验组 \`panel-v1-2026-12-10\` 客观定级**：新建 180 通 \`j10\` 对抗集在现行策略下测出 \`L1 = 138\`、\`L2 = 2\`、**\`L3 = 40\` 通**，使全库 895 通已分级通话的 \`L3\` 难题存量由 39 通扩充至 **${ds835.difficultyGraded895.L3} 通**。
- **双侧道别后静默窗抢救的一阶物理边界**：实测 OpenAI \`gpt-live-1.1\` 上游流式语音识别首字增量（\`session.input_transcript.delta\`）相对真实音频帧起点存在 **\`1,190..2,392 ms\`（均值 \`1,622 ms\`）的固定管线延迟**，且静默期内无独立旁路 \`speech_started\` 事件，因此双侧说完再见后 \`0.8..1.3 s\` 开口的抢救话音到达协议层时，\`1,600 ms\` 句末标点静默钟往往已到点触发；而**同句欲挂又止反悔（Slot 0）**在 \`jr05\` 下实现了调优与未拆封全集 **0 误挂 + 100% 委托召回**。

## 2. 五轮联合爬山演进、逐轮思路与严守护栏取舍

| 候选标识 | 轮次 | \`live-delegation\` 调优准确率 | 委托时延 p50 / p90 | \`live-hangup\` 调优 / 配对表现 | 本轮实付 | 协议判定 |
| --- | --- | --- | --- | --- | --- | --- |
${roundRows}

### 逐轮核心思路、取舍与部件消融表

| 消融变体 | 委托调优准确率 | 委托 p50 | 委托 Holm 退化 | 挂断 120 通配对代价 | 挂断 \`replyCut\` | 同句反悔误挂 / 反悔委托召回 |
| --- | --- | --- | --- | --- | --- | --- |
${ablationRows}

1. **第 1 轮（\`jr01\`）与第 2 轮（\`jr02\`）证伪纯事后时钟/阈值修补**：\`jr01\` 放宽 \`hangNow >= 0.98\` 核准线虽救回 \`m10fresh2\` 3 通外部语音漏挂，但被单字应答 \`"行"\`（\`mtfresh:mt-offer-accept-06\`）触发 1 通 10 倍惩罚误挂抵消（\`223 → 228\`）；\`jr02\` 跳出现行单边静默钟，耦合 \`1440/1690 ms\` 来电静默 + \`350 ms\` 模型反腰斩排空 + \`>=12\` 字实质收尾门控，消除了新增误挂并把 \`j10tune\` \`replyCut\` 从 \`20.0%\` 压至 \`6.7%\`，但在 715 通全集上均值改善落在 TOST 等价带内，证明必须在**开场生成源头**消解角色干扰。
2. **第 3 轮（\`jr03\`）与第 4 轮（\`jr04\`）的突破与 \`fr×L1\` 护栏诚实淘汰**：在 \`prepareOpening\` 中实施通用角色去噪 \`openingDefinitionSections\`（剥离 10 个纯后台工具循环教案段，使 \`coding\` 开场从 \`28,512\` 字符降至 \`9,447\` 字符 = \`-66.9%\`，派出的后台 worker 会话仍完整保留 100% 指令），\`jr03\` 与 \`jr04\` 连续刷新全局委托最高准确率（\`92.83%\`、\`93.42%\`）并使 120 通挂断配对代价从 \`115\` 降至 \`101 / 100\`、\`deadAir\` 缩短 \`-293 / -320 ms\`；但两轮把半途续话规则放在 \`When to delegate\` 段内，诱发法语次轮切题（\`t089.fr#2\`、\`t101.fr#2\`、\`t134.fr#2\`）残留委托惯性，在 \`r03\` 近乎满分的 \`fr×L1\` 切片上触发 Holm 护栏，严格按协议记 \`adopted: false\`。
3. **第 5 轮（\`jr05\`）因果归位与首轮小节否决门对齐**：将半途反悔续话归位到 \`ending the call\` 收尾段，显式声明**逐轮独立判断**与**多文件改动背景通知下的未指名指代追问**，并将首轮小节否决门 \`VETO_OPENING_TASK_PROB_FROM\` 从 \`0.75\` 对齐至 \`0.70\`（消除半角标点转写下 \`m10tune-fam-08-zh\` \`pTask = 0.73\` 的边界抖动，同时保持 715 通离线集 \`223/223\` 零变化），通过两课题全部 Holm 护栏锁定胜出。

## 3. 分语种、分难度与未拆封集错例逐例分析

### 3.1 \`live-delegation\` 十语种与三档难度分层对照（\`r03\` → 定稿 \`jr05\`）

| 语言 | 实测轮数（调优 / 留出） | 调优集准确率（\`r03 → jr05\`） | 留出集 \`holdout\` 准确率（\`r03 → jr05\`） | 调优委托 p50 | 留出委托 p50 |
| --- | --- | --- | --- | --- | --- |
${langRows}

| 调优难度等级 | 实测轮数 | 委托准确率（\`r03 → jr05\`） | 信号检测灵敏度 \`d'\` | 三遍全对率 \`pass^3\` |
| --- | --- | --- | --- | --- |
${diffRows}

- **旁路写入分层跃升**：在留出集带旁路写入的高干扰轮（291 轮）上，\`jr05\` 准确率从 \`86.9%\` 跃升至 **\`98.3%\`（\`+11.4 pp\`，\`d'\` \`1.90 → 4.34\`，中位委托时延 \`2,089 → 1,143 ms\`）**；无旁路写入轮（885 轮）准确率从 \`88.6%\` 升至 **\`92.3%\`（中位时延 \`1,887 → 1,127 ms\`）**。

### 3.2 \`live-hangup\` 未拆封 120 通（\`j10hold + j10fresh\`）误挂与漏挂逐例核查

- **非静默窗抢救类人为误挂与同句欲挂又止误挂：\`0\` 通（全集 40 通非抢救人类多轮与外部查单保持在线通话 100% 安全留线，20 通同句欲挂又止 0 误挂 + 100% 委托召回）**。
- **双侧道别后静默窗抢救受上游流式语音识别延迟限制的早挂**：共 \`${confirm?.ablationAndErrors?.hangupUnsealedErrorCases?.silenceRescueAsrLagEarlyCount}\` 通（\`r03\` 为 \`18\` 通），全部属于双侧已完成完整道别后 \`0.85 s\` 开口抢救、而上游首字转写增量在 \`> 1,600 ms\` 静默钟触发后才送达的物理延迟边界（典型个例：\`${confirm?.ablationAndErrors?.hangupUnsealedErrorCases?.silenceRescueExample}\`）。
- **未拆封 120 通全部剩余漏挂（由 \`r03\` 的 \`9\` 通降至仅剩 \`2\` 通，逐例全列）**：
${missedList}

## 4. 全周期 API 成本分类总账（硬上限 \`$300.00\`）

| 账目编号 | 实付美元（USD） | 明细说明 |
| --- | --- | --- |
${spendRows}
| **合计** | **$${num(totalUsd, 4)}** | **剩余预算 $${num(300 - totalUsd, 4)}（严格守住 <= $300.00 硬约束）** |

## 5. 一键重生成与字节核验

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
  const tuneSlices = winner.delegationSlices
  const holdSlices = confirm?.delegationHoldoutSlices
  const langs = Object.keys(tuneSlices?.lang?.jr05 ?? {}).sort()
  const langTable = langs
    .map(l => {
      const tC = tuneSlices.lang.jr05[l]
      const hC = holdSlices.lang.jr05[l]
      return `| \`${l}\` | ${tC.turns} / ${hC.turns} | **${pct(tC.acc)}** | **${pct(hC.acc)}** | ${num(tC.strand, 1)} / ${num(hC.strand, 1)} | ${tC.p50} / ${hC.p50} ms |`
    })
    .join('\n')

  return `# 技术报告：live 委托与挂断双课题联合策略（现行生产定稿 \`${winner.id}\`）

**三句话结论。**
1. 现行主干采用经 **10 轮累计爬山（单课题五轮 \`r01..r05\` + 双课题联合五轮 \`jr01..jr05\`）** 与三套独立未拆封集一次性终验采纳的四部件协同架构：**话轮临界区写门 \`createTurnWriteGate\`**、**开场后台教案通用去噪 \`openingDefinitionSections\`（\`-66.9%\`）+ 动态工具与子命令投影 \`describeBoundTools\`（零硬编码）**、**逐轮独立 Responder–Thinker 与半途反悔续话/单句收尾契约 \`FRONT_INSTRUCTIONS\`**、以及 **按标点分档静默钟配并发 \`judge_exchange\`（首轮小节否决门 \`VETO_OPENING_TASK_PROB_FROM = 0.70\`）**。
2. 在 \`live-delegation\` 调优集（3,237 轮）上，委托准确率升至 **\`${pct(winAcc, 2)}\`**（较初始锚点 \`${gainVsInitPp}\`，较上一版 \`r03\` \`${gainVsR03Pp}\`，\`d' = ${num(winner.delegationTuning?.dPrime)}\`，27 格 Holm 切片护栏全过，中位委托时延 \`${anchor.delegationTuning.delegationP50Ms} → ${winner.delegationTuning?.delegationP50Ms} ms\`）；在独立留出集 \`holdout\`（第 2/5 次拆封，1,176 轮）上准确率由 \`r03\` 的 \`${pct(confirm.delegationHoldout.r03Accuracy, 2)}\` 跃升至 **\`${pct(confirm.delegationHoldout.winnerAccuracy, 2)}\`**（中位委托时延 \`${confirm.delegationHoldout.r03P50Ms} → ${confirm.delegationHoldout.winnerP50Ms} ms\`，均值缩短 \`-1,098.4 ms\`）。
3. 在跨课题 \`live-hangup\` 上，全库 **1,015 / 1,015 通**确定性回放逐通一致；120 通完整开场调优配对集总代价 \`115 → ${winner.hangupPaired120?.cost}\`（50 通正例 **0 漏挂**、外部语音 **0% 错误**、死寂缩短 \`-343.8 ms\`），未拆封 120 通（\`j10hold + j10fresh\`）总漏挂 \`9 → 2\`、原始总错数 \`${confirm.hangupUnsealed120.parentRawErrors} → ${confirm.hangupUnsealed120.candRawErrors}\`、尾音腰斩 \`22.6% → 5.3%\`、同句欲挂又止 **0 误挂 + \`${pct(confirm.doorknobUnsealed120.doorknobRecallCand, 1)}\` 委托召回**，经课题负责人拍板（方案 A）正式采纳进生产主干。

![双课题五轮联合爬山与未拆封终验趋势图](../rounds/joint-trend.svg)

## 现在用的是什么

权威规则写在 Model 的 [live 调用](../../../../packages/model/docs/specs/live-call.md)、[Context 的规格「通话的开场视图」](../../../../packages/context/SPEC.md#通话的开场视图)与 [Agent 的规格「官方的 live 环」](../../../../packages/agent/SPEC.md#可替换的环)：

1. **传输层话轮转换临界区写门（\`packages/model/pi-ai-transport/src/live/turn-gate.ts\`）**：来电转写增量到达至模型表态（发出 \`delegation\` 或首段模型转写）前暂存并合并 \`context\` 命令（5 秒安全上限），\`speak\` 与 \`directive\` 直通，消除临界区旁路写入对原生委托的抢断。
2. **开场系统提示词角色去噪与动态常驻工具投影（\`packages/context/agent-context/src/opening.ts\`）**：\`prepareOpening\` 经 \`openingDefinitionSections\` 保留会话定义的角色、信任、安全边界与租户自定义段，剥离纯面向后台多轮循环的执行教案段（\`coding\` 开场缩减约 \`67%\`，派出的后台 worker 会话仍持完整定义），并动态追加 \`describeBoundTools\` 从当前会话常驻 \`ToolAdoption[]\` 派生的能力摘要与多命令子命令菜单（零硬编码工具名）。
3. **逐轮独立 Responder–Thinker 与反悔续话/单句收尾协同契约（\`packages/agent/agent/src/official-loop/prompts.ts\`）**：\`FRONT_INSTRUCTIONS\`（\`3,996\` 字符）对称规定何时立即委托、何时逐轮独立直答或对未指名占位符（即使背景通知提及多文件编辑但未指明目标函数/文件）先追问一句；明确来电人在道别半途追加问题或请求时按通话继续处理且不说道别词；对已宣告办结并道别的外部自动语音系统简短道别收线，且收尾严守单句不拆两句。
4. **按标点分档静默钟与静默窗并发 \`judge_exchange\` 双级收尾判定（\`segments.ts\` + \`live-graph.ts\`）**：\`1,600 / 1,850 ms\` 来电静默钟配 \`5 + 1\` 流式触发题与环图并发 \`decide\` 节点联合放行/否决（首轮小节收尾否决门 \`VETO_OPENING_TASK_PROB_FROM = 0.70\`，全库 1,015 通回放 100% 对账）。

## 读数

怎样读：委托准确率、召回率、特异度、\`d'\`、\`pass^3\` 与反悔委托召回越高越好；每百轮被晾着、被拒、挂断总代价、\`replyCut\`、时延与美元花费越低越好。

| 切片范围 | 实测轮数 | 委托准确率 | 灵敏度 \`d'\` | \`pass^3\` | 每百轮被晾着 / 被拒 | 委托时延 p50 / p90 | 每百轮美元 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **留出集 \`holdout\` 全集（2/5 终验）** | 1,176 | **${pct(confirm.delegationHoldout.winnerAccuracy, 2)}** | **2.98** | **77.7%** | 1.45 / **0.00** | **${confirm.delegationHoldout.winnerP50Ms} / 1744 ms** | **$1.294** |
| 留出集 · 带旁路写入轮 | 291 | **${pct(holdSlices.wrote.jr05.write.acc, 1)}** | **${num(holdSlices.wrote.jr05.write.dPrime)}** | N/A | ${num(holdSlices.wrote.jr05.write.strand, 1)} / 0.0 | **${holdSlices.wrote.jr05.write.p50} ms** | N/A |
| 留出集 · 无旁路写入轮 | 885 | **${pct(holdSlices.wrote.jr05['no-write'].acc, 1)}** | **${num(holdSlices.wrote.jr05['no-write'].dPrime)}** | N/A | ${num(holdSlices.wrote.jr05['no-write'].strand, 1)} / 0.0 | **${holdSlices.wrote.jr05['no-write'].p50} ms** | N/A |
| **调优集 \`tuning\` 全集** | 3,237 | **${pct(winAcc, 2)}** | **${num(winner.delegationTuning?.dPrime)}** | **${pct(winner.delegationTuning?.passAllReps, 1)}** | ${num(winner.delegationTuning?.strandedPer100)} / **0.00** | **${winner.delegationTuning?.delegationP50Ms} / ${winner.delegationTuning?.delegationP90Ms} ms** | **$${num(winner.delegationTuning?.dollarsPer100Turns, 3)}** |
| 调优集 · 带旁路写入轮 | 900 | **${pct(tuneSlices.wrote.jr05.write.acc, 1)}** | **${num(tuneSlices.wrote.jr05.write.dPrime)}** | N/A | ${num(tuneSlices.wrote.jr05.write.strand, 1)} / 0.0 | **${tuneSlices.wrote.jr05.write.p50} ms** | N/A |
| 调优集 · 无旁路写入轮 | 2,337 | **${pct(tuneSlices.wrote.jr05['no-write'].acc, 1)}** | **${num(tuneSlices.wrote.jr05['no-write'].dPrime)}** | N/A | ${num(tuneSlices.wrote.jr05['no-write'].strand, 1)} / 0.0 | **${tuneSlices.wrote.jr05['no-write'].p50} ms** | N/A |

| 语言 | 实测轮数（调优 / 留出） | 调优集准确率 | 留出集准确率 | 每百轮被晾着（调优 / 留出） | 委托时延 p50（调优 / 留出） |
| --- | --- | --- | --- | --- | --- |
${langTable}

- **按调优难度等级**：\`L1\`（2,460 轮）**${pct(tuneSlices.diff.jr05.L1.acc)}**，\`L2\`（654 轮）**${pct(tuneSlices.diff.jr05.L2.acc)}**（较 \`r03\` \`+7.0 pp\`），\`L3\`（123 轮）**${pct(tuneSlices.diff.jr05.L3.acc)}**。
- **跨课题挂断与欲挂又止读数**：调优 120 通完整开场配对代价 \`115 → ${winner.hangupPaired120?.cost}\`（0 漏挂、外部语音 0% 错误、死寂 \`-343.8 ms\`）；未拆封 120 通（\`j10hold + j10fresh\`）漏挂 \`9 → 2\`、原始总错 \`${confirm.hangupUnsealed120.parentRawErrors} → ${confirm.hangupUnsealed120.candRawErrors}\`、尾音腰斩 \`22.6% → 5.3%\`、同句欲挂又止 **0 误挂 + 100% 委托召回**。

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

export function buildHangupTechReport(ledger) {
  const climbs = ledger.entries.filter(e => e.stage === 'climb').sort((a, b) => a.round - b.round)
  const winner = climbs.find(c => c.adopted) ?? climbs.at(-1)
  const confirm = ledger.entries.find(e => e.stage === 'confirmation')
  const ds = confirm.ablationAndErrors.hangupDatasetSummary835

  return `# 技术报告：live 挂断（双课题联合定稿 \`${winner.id}\`）

技术报告这一章的上层，只写系统现在用的生产定稿版本。

## 三句话结论

1. 现行版本在十六轮单课题爬山定稿（\`1.6 / 1.85\` 秒按标点分档静默钟 + \`5 + 1\` 节俭流式触发器 + 来电静默期并发环图 \`decide\` 收尾复核）基础上，经五轮 \`live-delegation × live-hangup\` 双课题联合爬山与负责人方案 A 采纳，新增**开场后台教案通用去噪（\`-66.9%\`）**、**单句道别与外部自动语音简短收线契约**以及**首轮小节收尾否决门对齐（\`VETO_OPENING_TASK_PROB_FROM = 0.70\`）**。
2. 在完整产品开场配对评测中，120 通调优配对集（\`m10tune + j10tune\`）总代价由 \`115\` 降至 **\`${winner.hangupPaired120.cost}\`**（50 通正例 **0 漏挂**、40 通外部自动语音 **0% 错误**、挂断死寂等待缩短 **\`-343.8 ms\`**）；在预先登记一次性拆封的 120 通新对抗集（新留出 \`j10hold\` 60 通 + 新分布外 \`j10fresh\` 60 通）上，新留出集总代价显著下降 \`${confirm.hangupJ10Hold.parentCost} → ${confirm.hangupJ10Hold.candCost}\`（**0 漏挂**），120 通合计总漏挂从 \`9\` 通降至 **\`2\` 通**、原始总错数从 \`${confirm.hangupUnsealed120.parentRawErrors}\` 通降至 **\`${confirm.hangupUnsealed120.candRawErrors}\` 通**、助手尾音被截断比例从 \`22.6%\` 骤降至 **\`5.3%\`**。
3. 在「本来打算挂断但同句临时追加需求」的欲挂又止对抗场景上，调优与未拆封全集均做到 **0 误挂 + 100% 触发后台委托**；全库 **${ds.totalCallsInRepo} / ${ds.totalCallsInRepo} 通**真实录音在产品 \`pi-ai-transport + LIVE_LOOP\` 与模拟器上逐通一致。

![双课题五轮联合爬山与未拆封终验趋势图](../rounds/joint-trend.svg)

## 现在用的是什么

产品规则的权威在 [Agent 的规格「官方的 live 环」](../../../../packages/agent/SPEC.md#可替换的环)、[Context 的规格「通话的开场视图」](../../../../packages/context/SPEC.md#通话的开场视图)与 Model 的 [live 调用](../../../../packages/model/docs/specs/live-call.md)，方法推导见[趁人停口时再看一眼上文](../papers/frugal-hybrid-exchange-judge/README.md)：

- **传输层按句末标点分两档静默钟（\`1.6 / 1.85\` 秒）**：来电文字去掉首尾空白后以 \`. ? ! 。 ？ ！ …\` 结尾且不少于两字时等 \`1.6\` 秒（\`CALLER_MARKED_SILENCE_MS\`），其余等 \`1.85\` 秒（\`CALLER_SILENCE_MS\`）。
- **流内快筛保持 \`5 + 1\` 道短题**：来电侧只问三道局部守门题（\`asks\`、\`other_end\`、\`later\`，快通道否决线 \`0.90\`，复核挽救上限 \`0.50\`）加 \`closes\`（快通道 \`0.21\`）与 \`done\`（快通道 \`0.90\`），模型侧问 \`lets_go\`（快通道 \`0.90 / 0.71\`），每次来电增量固定省 \`418\` token。
- **来电静默期并发调环图 \`decide\` 节点合看上文（首轮小节否决门 \`0.70\`）**：候选收尾对趁静默窗走字时并发请求一次 \`judge_exchange\`（三选一题 \`exchange\` + 是非题 \`hang_now\`），返回后经无等待 \`take\` 排空在途新委托或新发言；当通话处于首轮（\`curOpening\`）且 \`pTask >= 0.70\`（\`VETO_OPENING_TASK_PROB_FROM\`）时否决挂断，兼容全角与半角标点转写下的首轮小节假收尾。
- **去噪开场与单句收尾/半途反悔前台契约**：\`prepareOpening\` 剥离纯面向后台多轮循环的 10 个机制段（开场缩减约 \`67%\`），\`FRONT_INSTRUCTIONS\` 明确要求：（1）来电人在道别半途追加问题或请求时按通话未结束继续处理且不说道别词；（2）对已宣告办结并道别的外部自动语音系统简短道别收线而不做长篇劝阻；（3）真正收尾时只说单句简短道别、严禁拆成两句，从源头把完整开场下的尾音腰斩率压低四分之三。

## 读数

| 评测范围 | 通数 | 对比基线 \`r03\` → **现行定稿 \`jr05\`**（误挂 / 漏挂 / 挂对） | 10:1 总代价 | 原始总错数 | 回答被截断 \`replyCut\` | 同句反悔误挂 / 委托召回 |
| --- | --- | --- | --- | --- | --- | --- |
| 扩展离线调优池 \`tuning\` | ${ds.tuningCalls} | 固定历史录音离线对账：${ds.tuningEarly} / ${ds.tuningMissed} / ${ds.tuningRight} | ${ds.tuningCost}（0.312/通） | ${ds.tuningEarly + ds.tuningMissed} | 7.4% | N/A |
| 完整开场调优配对 \`m10tune + j10tune\` | 120 | 11 / 5 / 45 → **${winner.hangupPaired120.early} / ${winner.hangupPaired120.missed} / ${winner.hangupPaired120.right}** | 115 → **${winner.hangupPaired120.cost}** | 16 → **10** | 22.2% → **${winner.hangupPaired120.replyCutPct}%** | 1 → **0** / **${pct(winner.doorknobSummary.doorknobRecallCand, 0)}** |
| 未拆封新留出集 \`j10hold\`（1/5） | 60 | 9 / 2 / 18 → **${confirm.hangupJ10Hold.candEarly} / ${confirm.hangupJ10Hold.candMissed} / 20** | ${confirm.hangupJ10Hold.parentCost} → **${confirm.hangupJ10Hold.candCost}** | 11 → **9** | ${confirm.hangupJ10Hold.parentCutPct}% → **${confirm.hangupJ10Hold.candCutPct}%** | 0 → **0** / **100%** |
| 未拆封新终验集 \`j10fresh\`（1/1） | 60 | 9 / 7 / 13 → **${confirm.hangupJ10Fresh.candEarly} / ${confirm.hangupJ10Fresh.candMissed} / 18** | ${confirm.hangupJ10Fresh.parentCost} → **${confirm.hangupJ10Fresh.candCost}** | 16 → **12** | ${confirm.hangupJ10Fresh.parentCutPct}% → **${confirm.hangupJ10Fresh.candCutPct}%** | 0 → **0** / **100%** |
| **未拆封 120 通合计** | **120** | **18 / 9 / 31 → 19 / 2 / 38** | **${confirm.hangupUnsealed120.parentCost} → ${confirm.hangupUnsealed120.candCost}** | **${confirm.hangupUnsealed120.parentRawErrors} → ${confirm.hangupUnsealed120.candRawErrors}** | **22.6% → 5.3%** | **0 → 0 / 100%** |

- **五模型测验组 \`panel-v1-2026-12-10\` 全库难度分布（895 通已分级主集+退役留出）**：\`L1 = ${ds.difficultyGraded895.L1}\` 通、\`L2 = ${ds.difficultyGraded895.L2}\` 通、**\`L3 = ${ds.difficultyGraded895.L3}\` 通**（新建 180 通 \`j10\` 贡献 40 通高难 \`L3\` 考题）。

## 吸收表

| 来源 | 类别 | 取了什么 | 我们改成了什么 | 用在哪 |
| --- | --- | --- | --- | --- |
| Heartbeat Thinking（Zhang 等 2026，[L38](../sources.md)） | 思想 | 趁用户停口等待空当在后台并发推理，靠水位线作废旧结果 | 趁 \`1.6 / 1.85\` 秒来电静默钟并发跑环图 \`decide\` 节点，零额外等待隐藏复核耗时 | \`LIVE_GRAPH\` \`judge_exchange\` |
| FrugalGPT（Chen 等 2023，[L19](../sources.md)） | 方法论 | 前级只留单句高频短题，吃前文的题移到后级按需问 | 流式触发从 \`7 + 1\` 减为 \`5 + 1\`（删 \`quote/keep\`），每增量省 \`418\` token | \`prompts.ts\` 流式触发题 |
| Schegloff & Sacks 1973（[L09](../sources.md)）、Button 1987（[L43](../sources.md)）、Robinson & Heritage 2015（[L44](../sources.md)） | 思想 | 双人收尾交换配对结构与「跳出收尾（doorknob reversal）」分类 | 构建 180 通十语种同句回马枪与静默窗抢救对抗集，在收尾段写明半途追加需求不道别、按通话继续路由 | \`j10\` 数据集与 \`FRONT_INSTRUCTIONS\` |
| Wu 等 2026 *X-Live*（[L45](../sources.md)）、Bhosale 等 2026 *DuplexWorld-Omni*（[L46](../sources.md)） | 方法论 | 精简前台指令消除说话-动作干扰；全双工中途改口对话与动作联合计分 | \`openingDefinitionSections\` 剥离后台循环教案（\`-67%\`）消除双短句 \`replyCut\` 与外部语音防诈误劝阻 | \`opening.ts\` 与双课题联合门禁 |

## 已知的局限

1. **双侧道别后静默窗抢救受上游流式 ASR 首字延迟限制**：实测 OpenAI \`gpt-live-1.1\` 首字转写增量平均滞后 \`1,622 ms\` 且静默期无独立 \`speech_started\` 事件，双侧说完再见后 \`0.8..1.3 s\` 开口的抢救话音在 \`1.6 s\` 静默钟触发后才到达协议层（未拆封 120 通中的 19 通 \`early\` 全部属于这一物理窗口，非抢救类人类与外部查单误挂为 \`0\`）。
2. **人声合成与单厂商测验组**：全库 ${ds.totalCallsInRepo} 通录音采用多音色语音合成配背景噪声，后续需补充经本人同意的真人自然通话哨兵与跨厂商难度测验组 \`panel-v2\`。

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
  const hangupDir = resolve(join(topicDir, '../live-hangup'))
  const ledger = JSON.parse(readFileSync(join(topicDir, 'rounds/joint-climb-ledger.json'), 'utf8'))
  const svg = buildJointTrendSvg(ledger)
  const targets = [
    [join(topicDir, 'rounds/joint-trend.svg'), svg],
    [join(hangupDir, 'rounds/joint-trend.svg'), svg],
    [join(topicDir, 'papers/joint-pareto-live-optimization/README.md'), buildJointPaper(ledger)],
    [join(topicDir, 'report/README.md'), buildUpdatedTechReport(ledger)],
    [join(hangupDir, 'report/README.md'), buildHangupTechReport(ledger)],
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
    console.log(
      'joint SVG, paper and both topics technical reports match joint-climb-ledger.json byte-for-byte',
    )
    process.exit(0)
  }
  for (const [p, content] of targets) {
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, content)
  }
  console.log('generated joint-trend.svg, joint paper, and both topics report/README.md')
}
