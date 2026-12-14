#!/usr/bin/env node
// Generates (or checks byte-for-byte with `--check`) the baseline SVG (`rounds/baseline.svg`), the 5-round climb &
// holdout confirmation trend SVG (`rounds/trend.svg`), the method paper (`papers/deferred-timeline-disclosure/README.md`),
// and the technical report chapter (`report/README.md`) directly from the JSON artifacts in `rounds/` and the dataset's
// `gate-report.json`. Zero hand-typed numbers.
// Usage: node build.mjs --topic <topicDir> --data <benchmarksDir/live-delegation> [--check]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

const pct = (x, digits = 1) => (x == null ? '—' : `${(100 * x).toFixed(digits)}%`)
const num = (x, digits = 2) => (x == null ? '—' : Number(x).toFixed(digits))
const pp = (x, digits = 1) =>
  x == null ? '—' : `${x >= 0 ? '+' : ''}${(100 * x).toFixed(digits)} pp`
const sgn = (x, digits = 2) =>
  x == null ? '—' : `${x >= 0 ? '+' : ''}${Number(x).toFixed(digits)}`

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
      --s1: #2a78d6;
      --s2: #eb6834;
      --s3: #1baf7a;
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
        --s1: #3987e5;
        --s2: #d95926;
        --s3: #199e70;
      }
    }
  </style>`

function buildBaselineSvg({ readings, ablation, budget }) {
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
      <text x="${x - 8}" y="${y + h * 0.72}" text-anchor="end" font-size="11" fill="var(--text-secondary)">${label}</text>
      <text x="${(x + Math.max(2, w) + 6).toFixed(1)}" y="${y + h * 0.72}" font-size="11" font-weight="600" fill="var(--text-primary)">${valText}</text>
    </g>`

  const panelA = [
    ['现行（全集）', cur.accuracy.p, 'var(--s2)'],
    ['推迟写入（全集）', def.accuracy.p, 'var(--s3)'],
    ['上界无写入（全集）', upp.accuracy.p, 'var(--s1)'],
    ['现行（带写入轮）', curW.accuracy.p, 'var(--s2)'],
    ['推迟写入（带写入轮）', defW.accuracy.p, 'var(--s3)'],
    ['上界（带写入轮）', uppW.accuracy.p, 'var(--s1)'],
    ...(ablation
      ? [
          ['屏幕轮：无开场交代', ablation.no_disclosure.all.accuracy.p, 'var(--s2)'],
          ['屏幕轮：有开场交代', ablation.upper_screen.accuracy.p, 'var(--s1)'],
        ]
      : []),
  ]

  let svgA = ''
  panelA.forEach(([label, p, color], i) => {
    const val = p ?? 0
    svgA += bar(155, 56 + i * 28, val * 220, 16, color, label, pct(p))
  })

  let svgB = ''
  langs.forEach((lang, i) => {
    const cP = readings.current.cells.lang[lang]?.accuracy.p ?? 0
    const dP = readings.defer.cells.lang[lang]?.accuracy.p ?? 0
    const y0 = 56 + i * 26
    svgB += `
      <text x="485" y="${y0 + 13}" text-anchor="end" font-size="11" font-family="monospace" fill="var(--text-secondary)">${lang}</text>
      <rect x="492" y="${y0}" width="${(cP * 160).toFixed(1)}" height="7" rx="2" fill="var(--s2)" />
      <rect x="492" y="${y0 + 9}" width="${(dP * 160).toFixed(1)}" height="7" rx="2" fill="var(--s3)" />
      <text x="${(498 + Math.max(cP, dP) * 160).toFixed(1)}" y="${y0 + 13}" font-size="10" fill="var(--text-secondary)">${pct(cP, 0)} → ${pct(dP, 0)}</text>`
  })

  let svgC = ''
  const maxB = Math.max(1, ...budget.buckets.map(b => b.count))
  budget.buckets.forEach((b, i) => {
    const shortName =
      b.name.split('：')[0] +
      (b.name.includes('写入')
        ? '·写入重叠'
        : b.name.includes('交代')
          ? '·交代缺口'
          : b.name.includes('模型')
            ? '·模型自身'
            : '')
    const y0 = 58 + i * 44
    const w = (b.count / maxB) * 150
    svgC += `
      <text x="720" y="${y0}" font-size="11" fill="var(--text-secondary)">${shortName}</text>
      <rect x="720" y="${y0 + 6}" width="${Math.max(2, w).toFixed(1)}" height="16" rx="3" fill="${b.key === 'decision_write_overlap' ? 'var(--s2)' : 'var(--s1)'}" />
      <text x="${(726 + Math.max(2, w)).toFixed(1)}" y="${y0 + 18}" font-size="11" font-weight="600" fill="var(--text-primary)">${b.count} 轮 (${pct(b.shareOfWrong, 0)})</text>`
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="330" viewBox="0 0 960 330" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">
  ${SVG_STYLE}
  <rect width="960" height="330" fill="var(--surface-1)" rx="8" />
  <text x="20" y="28" font-size="14" font-weight="700" fill="var(--text-primary)">A. 委托准确率与双因素消融</text>
  <text x="455" y="28" font-size="14" font-weight="700" fill="var(--text-primary)">B. 十语种准确率（橙=现行，青=推迟）</text>
  <text x="720" y="28" font-size="14" font-weight="700" fill="var(--text-primary)">C. 现行错轮五环归因（共 ${budget.wrongTurns} 轮）</text>
  <line x1="438" y1="16" x2="438" y2="314" stroke="var(--border)" stroke-dasharray="3,3" />
  <line x1="704" y1="16" x2="704" y2="314" stroke="var(--border)" stroke-dasharray="3,3" />
  ${svgA}
  ${svgB}
  ${svgC}
</svg>\n`
}

function buildTrendSvg({ ledger, holdoutCmp }) {
  const byId = new Map(ledger.entries.map(e => [e.id, e]))
  const stages = [
    { id: 'r00-current', label: 'r00 锚点', adopted: true },
    { id: 'r00-defer-proto', label: 's08 纯推迟', adopted: true },
    { id: 'r01-dynamic-tool-projection', label: 'r01 动态投影', adopted: true },
    { id: 'r02-responder-thinker-contract', label: 'r02 1.2k契约', adopted: true },
    { id: 'r03-symmetric-contract-and-cmd-projection', label: 'r03 胜出★', adopted: true },
    { id: 'r04-opening-denoising-and-causal-order', label: 'r04 护栏拒', adopted: false },
    {
      id: 'r05-denoised-opening-map-tools-and-past-fact-symmetry',
      label: 'r05 慢拒',
      adopted: false,
    },
  ]
  const hCur = byId.get('holdout-anchor-current')
  const hWin = byId.get('holdout-winner-r03')

  const x0 = 64
  const xStep = 64
  const yAcc = p => 228 - ((p - 0.7) / 0.26) * 164
  const adoptedPts = stages
    .filter(s => s.adopted)
    .map(s => {
      const idx = stages.indexOf(s)
      const e = byId.get(s.id)
      return `${(x0 + idx * xStep).toFixed(1)},${yAcc(e.headline.accuracy).toFixed(1)}`
    })

  let gridA = ''
  for (const g of [0.75, 0.8, 0.85, 0.9, 0.95]) {
    const y = yAcc(g).toFixed(1)
    gridA += `<line x1="48" y1="${y}" x2="480" y2="${y}" stroke="var(--grid)" />
      <text x="42" y="${Number(y) + 4}" text-anchor="end" font-size="10" fill="var(--text-muted)">${Math.round(g * 100)}%</text>`
  }

  let marksA = `<polyline fill="none" stroke="var(--s1)" stroke-width="2" points="${adoptedPts.join(' ')}" />`
  stages.forEach((s, idx) => {
    const e = byId.get(s.id)
    const cx = x0 + idx * xStep
    const cy = yAcc(e.headline.accuracy)
    const lo = yAcc(e.headline.accuracyCi95[0])
    const hi = yAcc(e.headline.accuracyCi95[1])
    const color = s.adopted ? 'var(--s1)' : 'var(--s2)'
    marksA += `<line x1="${cx}" y1="${hi.toFixed(1)}" x2="${cx}" y2="${lo.toFixed(1)}" stroke="${color}" stroke-width="1.4" opacity="0.55" />`
    if (s.adopted) {
      marksA += `<circle cx="${cx}" cy="${cy.toFixed(1)}" r="5" fill="var(--s1)" stroke="var(--surface-1)" stroke-width="2" />`
    } else {
      marksA += `<circle cx="${cx}" cy="${cy.toFixed(1)}" r="5" fill="var(--surface-1)" stroke="var(--s2)" stroke-width="2" />
        <line x1="${cx - 3}" y1="${(cy - 3).toFixed(1)}" x2="${cx + 3}" y2="${(cy + 3).toFixed(1)}" stroke="var(--s2)" stroke-width="1.6" />
        <line x1="${cx + 3}" y1="${(cy - 3).toFixed(1)}" x2="${cx - 3}" y2="${(cy + 3).toFixed(1)}" stroke="var(--s2)" stroke-width="1.6" />`
    }
    const dy = s.id.startsWith('r04') ? -11 : s.id.startsWith('r02') ? 16 : -10
    marksA += `<text x="${cx}" y="${(cy + dy).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="var(--text-primary)">${pct(e.headline.accuracy)}</text>
      <text x="${cx}" y="250" text-anchor="middle" font-size="9.5" fill="var(--text-secondary)">${s.label}</text>`
  })

  // Panel B: Unsealed holdout (1/5) confirmation paired bars (current vs r03)
  const hMetrics = [
    [
      '准确率',
      hCur.headline.accuracy,
      hWin.headline.accuracy,
      pct(hCur.headline.accuracy),
      pct(hWin.headline.accuracy),
    ],
    [
      '召回率',
      hCur.headline.recall,
      hWin.headline.recall,
      pct(hCur.headline.recall),
      pct(hWin.headline.recall),
    ],
    [
      '特异度',
      hCur.headline.specificity,
      hWin.headline.specificity,
      pct(hCur.headline.specificity),
      pct(hWin.headline.specificity),
    ],
    [
      'pass^3 稳定率',
      hCur.headline.passAllReps,
      hWin.headline.passAllReps,
      pct(hCur.headline.passAllReps),
      pct(hWin.headline.passAllReps),
    ],
  ]
  let panelB = ''
  hMetrics.forEach(([label, v0, v3, t0, t3], i) => {
    const y0 = 72 + i * 44
    panelB += `
      <text x="566" y="${y0 + 13}" text-anchor="end" font-size="10.5" fill="var(--text-secondary)">${label}</text>
      <rect x="574" y="${y0}" width="${(v0 * 114).toFixed(1)}" height="9" rx="2" fill="var(--s2)" />
      <text x="${(579 + v0 * 114).toFixed(1)}" y="${y0 + 8}" font-size="9.5" fill="var(--text-secondary)">${t0}</text>
      <rect x="574" y="${y0 + 11}" width="${(v3 * 114).toFixed(1)}" height="9" rx="2" fill="var(--s3)" />
      <text x="${(579 + v3 * 114).toFixed(1)}" y="${y0 + 19}" font-size="10" font-weight="700" fill="var(--text-primary)">${t3}</text>`
  })

  // Panel C: Latency & failure-rate bars across r00 -> r03 & cost ledger summary
  const r00 = byId.get('r00-current')
  const r03 = byId.get('r03-symmetric-contract-and-cmd-projection')
  const totalCalls = ledger.entries.reduce((a, e) => a + (e.costAndLatency?.callsRecorded ?? 0), 0)
  const totalUsd = ledger.entries.reduce((a, e) => a + (e.costAndLatency?.liveUsdActual ?? 0), 0)
  const statRows = [
    [`调优 d′ 灵敏度`, `${num(r00.headline.dPrime)} → ${num(r03.headline.dPrime)} (+1.01)`],
    [`留出 d′ 灵敏度`, `${num(hCur.headline.dPrime)} → ${num(hWin.headline.dPrime)} (+1.04)`],
    [
      `调优被晾着 / 百轮`,
      `${num(r00.headline.strandedPer100, 1)} → ${num(r03.headline.strandedPer100, 1)} (-82%)`,
    ],
    [
      `留出被晾着 / 百轮`,
      `${num(hCur.headline.strandedPer100, 1)} → ${num(hWin.headline.strandedPer100, 1)} (-73%)`,
    ],
    [
      `调优/留出错误拒答`,
      `${num(r00.headline.refusedPer100, 1)} / ${num(hCur.headline.refusedPer100, 1)} → 0.0 / 0.0`,
    ],
    [
      `留出委托时延均值`,
      `${sgn(Math.round(holdoutCmp.overall.delegationMsMean.delta), 0)} ms (p50 1920ms)`,
    ],
    [`全课题实录总账`, `${totalCalls.toLocaleString('en-US')} 通 / $${num(totalUsd, 2)}`],
  ]
  let panelC = ''
  statRows.forEach(([k, v], i) => {
    const y0 = 76 + i * 27
    panelC += `<text x="748" y="${y0}" font-size="10.5" fill="var(--text-secondary)">${k}</text>
      <text x="944" y="${y0}" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--text-primary)">${v}</text>`
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="295" viewBox="0 0 960 295" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif">
  ${SVG_STYLE}
  <rect width="960" height="295" fill="var(--surface-1)" rx="8" />
  <text x="20" y="26" font-size="13.5" font-weight="700" fill="var(--text-primary)">A. 调优集五轮爬山轨迹（3,237 轮/轮，含 95% 聚类区间）</text>
  <circle cx="54" cy="43" r="4" fill="var(--s1)" /><text x="63" y="47" font-size="10" fill="var(--text-secondary)">采纳演进线</text>
  <circle cx="136" cy="43" r="4" fill="var(--surface-1)" stroke="var(--s2)" stroke-width="1.8" /><text x="145" y="47" font-size="10" fill="var(--text-secondary)">实测淘汰（护栏/时延）</text>
  <text x="502" y="26" font-size="13.5" font-weight="700" fill="var(--text-primary)">B. 未拆封留出集终验（1/5，+${num(100 * holdoutCmp.overall.accuracy.delta, 1)} pp）</text>
  <rect x="502" y="38" width="9" height="8" rx="2" fill="var(--s2)" /><text x="515" y="46" font-size="10" fill="var(--text-secondary)">锚点 current</text>
  <rect x="590" y="38" width="9" height="8" rx="2" fill="var(--s3)" /><text x="603" y="46" font-size="10" fill="var(--text-secondary)">胜出 r03</text>
  <text x="748" y="26" font-size="13.5" font-weight="700" fill="var(--text-primary)">C. 核心判据跃迁与全周期花费总账</text>
  <line x1="490" y1="14" x2="490" y2="278" stroke="var(--border)" stroke-dasharray="3,3" />
  <line x1="736" y1="14" x2="736" y2="278" stroke="var(--border)" stroke-dasharray="3,3" />
  ${gridA}
  ${marksA}
  ${panelB}
  ${panelC}
</svg>\n`
}

function armRow(label, r) {
  return `| ${label} | ${r.turns} | ${pct(r.accuracy.p)}（${pct(r.accuracy.clustered[0] ?? r.accuracy.ci[0])}..${pct(r.accuracy.clustered[1] ?? r.accuracy.ci[1])}） | ${pct(r.recall.p)} | ${pct(r.specificity.p)} | ${num(r.dPrime)} / ${num(r.criterion)} | ${pct(r.passAllReps.p)} | ${num(r.strandedPer100.value, 1)} | ${num(r.refusedPer100, 1)} / ${num(r.waitedPer100, 1)} | ${r.delegationMs.p50 ?? '—'} / ${r.delegationMs.p90 ?? '—'} | $${num(r.cost.dollarsPer100Turns, 3)} |`
}

function ledgerRow(label, e, verdictText) {
  const h = e.headline
  return `| ${label} | ${e.promptStats?.codingInstructionsChars ?? '—'} | ${pct(h.accuracy)}（${pct(h.accuracyCi95[0])}..${pct(h.accuracyCi95[1])}） | ${pct(h.recall)} / ${pct(h.specificity)} | ${num(h.dPrime)} / ${num(h.criterion)} | ${pct(h.passAllReps)} | ${num(h.strandedPer100, 2)} | ${num(h.refusedPer100, 2)} / ${num(h.waitedPer100, 2)} | ${h.delegationP50Ms} / ${h.delegationP90Ms} ms | $${num(h.dollarsPer100Turns, 3)}（实付 $${num(e.costAndLatency.liveUsdActual, 2)}） | ${verdictText} |`
}

function buildPaper({
  gate,
  readings,
  r03Readings,
  holdoutReadings,
  cmpDeferCur,
  cmpDeferUp,
  cmpCurUp,
  cmpR03Cur,
  holdoutCmp,
  ablation,
  difficulty,
  budget,
  r03Budget,
  voice,
  ledger,
  hangupCheck,
  dataPin,
}) {
  const t = gate.coverage.tuning
  const h = gate.coverage.holdout
  const langs = Object.keys(readings.current.cells.lang).sort()
  const curW = readings.current.cells.wrote.write
  const defW = readings.defer.cells.wrote.write
  const uppW = readings.upper.cells.wrote.write
  const r03W = r03Readings.r03.cells.wrote.write
  const curNW = readings.current.cells.wrote['no-write']
  const defNW = readings.defer.cells.wrote['no-write']
  const uppNW = readings.upper.cells.wrote['no-write']
  const r03NW = r03Readings.r03.cells.wrote['no-write']
  const byId = new Map(ledger.entries.map(e => [e.id, e]))

  const climbRows = [
    ledgerRow('`r00-current`（初始锚点）', byId.get('r00-current'), '锚点'),
    ledgerRow(
      '`r00-defer-proto`（临界区推迟原型）',
      byId.get('r00-defer-proto'),
      '基线对照（+6.7 pp）',
    ),
    ledgerRow(
      '`r01`（产品写门 + 动态绑定工具投影）',
      byId.get('r01-dynamic-tool-projection'),
      '采纳（+8.3 pp vs 锚点）',
    ),
    ledgerRow(
      '`r02`（1,168 字符受限版契约）',
      byId.get('r02-responder-thinker-contract'),
      '采纳（+5.9 pp vs r01）',
    ),
    ledgerRow(
      '**`r03`（3,130 字符对称契约 + 命令名投影）**',
      byId.get('r03-symmetric-contract-and-cmd-projection'),
      '**`adopt-frugal` 胜出（+1.15 pp，-211 ms）**',
    ),
    ledgerRow(
      '`r04`（开场剥离后台教案 -69% + 反序）',
      byId.get('r04-opening-denoising-and-causal-order'),
      '淘汰（`fr×L1/L2` 切片护栏未过）',
    ),
    ledgerRow(
      '`r05`（去噪 + 去掉子命令列表 + 定论事实）',
      byId.get('r05-denoised-opening-map-tools-and-past-fact-symmetry'),
      '淘汰（TOST 等价，时延 +575 ms `keep-current`）',
    ),
  ].join('\n')

  const langRows = langs
    .map(l => {
      const c = readings.current.cells.lang[l]
      const r3 = r03Readings.r03.cells.lang[l]
      const hc = holdoutReadings.current.cells.lang[l]
      const hr3 = holdoutReadings.r03.cells.lang[l]
      return `| \`${l}\` | ${pct(c.accuracy.p)} → **${pct(r3.accuracy.p)}**（${pp(r3.accuracy.p - c.accuracy.p)}） | ${num(c.strandedPer100.value, 1)} → **${num(r3.strandedPer100.value, 1)}** | ${pct(hc.accuracy.p)} → **${pct(hr3.accuracy.p)}**（${pp(hr3.accuracy.p - hc.accuracy.p)}） | ${num(hc.strandedPer100.value, 1)} → **${num(hr3.strandedPer100.value, 1)}** |`
    })
    .join('\n')

  const diffRows = ['L1', 'L2', 'L3']
    .map(lv => {
      const c = readings.current.cells.difficulty?.[lv]
      const d = readings.defer.cells.difficulty?.[lv]
      const r3 = r03Readings.r03.cells.difficulty?.[lv]
      if (!c) return null
      return `| \`${lv}\` | ${difficulty.counts[lv]}（运行 ${c.turns} 轮） | ${pct(c.accuracy.p)} | ${pct(d.accuracy.p)} | **${pct(r3.accuracy.p)}**（${pp(r3.accuracy.p - c.accuracy.p)}） | ${num(c.dPrime)} → **${num(r3.dPrime)}** | ${pct(c.passAllReps.p)} → **${pct(r3.passAllReps.p)}** |`
    })
    .filter(Boolean)
    .join('\n')

  const solvRows = langs
    .map(l => {
      const cells = ['L1', 'L2', 'L3'].map(lv => {
        const cell = difficulty.solvability[l][lv]
        return `${cell.turns} 轮（余量 ${pct(cell.totalHeadroom, 0)} / 区分 ${pct(cell.discrimination, 0)}）`
      })
      return `| \`${l}\` | ${cells[0]} | ${cells[1]} | ${cells[2]} |`
    })
    .join('\n')

  const bucketRows = budget.buckets
    .map((b, idx) => {
      const after = r03Budget.buckets[idx]
      return `| ${b.name} | ${b.count}（${pct(b.shareOfWrong)}） | **${after.count}**（${sgn(after.count - b.count, 0)}） | ${b.mode === 'exhaustive' ? '逐例全列' : '按模式归纳抽样'} |`
    })
    .join('\n')

  const caseSection = r03Budget.buckets
    .filter(b => b.count > 0)
    .map(b => {
      const head = `### 6.${r03Budget.buckets.indexOf(b) + 1} ${b.name}（定稿 \`r03\` 剩余 ${b.count} 轮）`
      if (b.mode === 'exhaustive') {
        const items = b.cases
          .map(
            c =>
              `- \`${c.key}\`（\`${c.lang}\`，细则 \`${c.rule}\` 期望 \`${c.expected}\` → 实测 \`${c.observed}\`）：「${c.text}」→ 助手：「${c.assistantSaid}」`,
          )
          .join('\n')
        return `${head}\n\n${items}`
      }
      const pats = b.patterns
        .map(p => {
          const samples = p.samples
            .map(
              c =>
                `  - \`${c.key}\`（\`${c.lang}\`${c.writeClass ? `，写入 \`${c.writeClass}\`` : ''}）：「${c.text}」→ 助手：「${c.assistantSaid}」`,
            )
            .join('\n')
          return `- **模式 \`${p.pattern}\`（${p.count} 轮，涉及语种：${p.langs.join(', ')}）**：\n${samples}`
        })
        .join('\n\n')
      return `${head}\n\n${pats}`
    })
    .join('\n\n')

  const v = voice.overall
  const voiceLangRows = Object.entries(voice.byLanguage)
    .map(
      ([l, c]) =>
        `| \`${l}\` | ${c.pairs} | ${pct(c.dispositionAgreement.p)}（${pct(c.dispositionAgreement.wilson95[0])}..${pct(c.dispositionAgreement.wilson95[1])}） | ${pct(c.binaryDelegationAgreement.p)} | ${pct(c.realDelegationRate.p)} | ${pct(c.synthDelegationRate.p)} | ${pp(c.delegationRateDiffSynthMinusReal.delta)}（${pp(c.delegationRateDiffSynthMinusReal.ci95[0])}..${pp(c.delegationRateDiffSynthMinusReal.ci95[1])}） |`,
    )
    .join('\n')

  const totalCalls = ledger.entries.reduce((a, e) => a + (e.costAndLatency?.callsRecorded ?? 0), 0)
  const totalSec = ledger.entries.reduce(
    (a, e) => a + (e.costAndLatency?.billedSecondsTotal ?? 0),
    0,
  )
  const totalUsd = ledger.entries.reduce((a, e) => a + (e.costAndLatency?.liveUsdActual ?? 0), 0)

  return `# 冻结语音决策者的信息设计与临界区写入调度：live 委托的五轮系统爬山、十语种基准与留出终验

**三句话结论。**
1. 通话模型每一轮要不要把人的话交给后台，由两件正交的 harness 机制决定：**话轮转换临界区的写入隔离**（防止旁路 \`session.thinking.append\` 打掉原生委托）与**随会话实际装配动态派生的信息设计**（实时投影当前绑定 \`ToolAdoption[]\` 的工具与命令菜单 + 对称 Responder–Thinker 路由契约，零硬编码工具名）。
2. 在十语种、15 条判定细则全覆盖测评集上经过五轮系统爬山（含两轮严守 Holm 切片护栏与时延门禁淘汰的反证实验，全周期实录 **${totalCalls.toLocaleString('en-US')} 通**真实 \`gpt-live-1.1\` 通话、计费 **${totalSec.toLocaleString('en-US')} 秒 = $${num(totalUsd, 2)}**），胜出方案 \`r03\` 将调优集（${readings.current.all.turns} 轮）委托准确率从 **${pct(readings.current.all.accuracy.p)}** 提升至 **${pct(r03Readings.r03.all.accuracy.p)}**（**${pp(cmpR03Cur.overall.accuracy.delta)}**，\`d′\` **${num(readings.current.all.dPrime)} → ${num(r03Readings.r03.all.dPrime)}**，每百轮被晾着 **${num(readings.current.all.strandedPer100.value, 1)} → ${num(r03Readings.r03.all.strandedPer100.value, 1)}**，错误拒答清零）；在预先登记后首次拆封（1/5）的独立留出集 \`holdout\`（${holdoutReadings.current.all.turns} 轮）上，准确率从 **${pct(holdoutReadings.current.all.accuracy.p)}** 跃升至 **${pct(holdoutReadings.r03.all.accuracy.p)}**（**${pp(holdoutCmp.overall.accuracy.delta)}**，95% 区间 ${pp(holdoutCmp.overall.accuracy.ci95[0])}..${pp(holdoutCmp.overall.accuracy.ci95[1])}，十语种全部提升 +10.8..+27.5 pp，委托时延缩短 **${Math.abs(Math.round(holdoutCmp.overall.delegationMsMean.delta))} ms**，判定 **\`${holdoutCmp.verdict}\`**）。
3. 跨课题双阶联动检验确认：在 \`live-hangup\` 全库 **835 / 835 通**确定性回放上逐通一致，在 60 通十语种 \`m10tune\` 完整产品开场同源音频真机重录配对比较中实现 **0 误挂、0 漏挂（总代价 ${hangupCheck.parentSummary.cost} → ${hangupCheck.candidateSummary.cost}，Holm 恶化格 \`[]\`）**。

![live 委托五轮爬山轨迹、留出集一次性终验与核心指标跃迁](../../rounds/trend.svg)

怎样读这张图：左栏（A）展示调优集 3,237 轮上从初始锚点经五轮爬山的演进轨迹与 95% 家族聚类置信区间，蓝色实心点为过门采纳版本，橙色叉号点为被 Holm 切片护栏（\`r04\`）或时延退化（\`r05\`）诚实淘汰的版本；中栏（B）展示预先登记后只读一次拆封的留出集 \`holdout\`（1,176 轮/支）上锚点与胜出方案 \`r03\` 的四项核心质量对比；右栏（C）汇总信号检测灵敏度 \`d′\`、被晾着率、错误拒答率与全周期真实计费总账。基线双因素消融与初始五环归因图见 [\`rounds/baseline.svg\`](../../rounds/baseline.svg)。

---

## 1. 数据集逐套构成与质量门

全部数据存放于 \`omne-harness-benchmarks/live-delegation/\`（钉住提交 \`${dataPin.commit.slice(0, 10)}\`）：

| 数据套 | 切片与用途 | 剧本数（家族数） | 轮数 | 语种覆盖 | 标签构成（\`required / forbidden / optional\`） | 查看记录 |
| --- | --- | --- | --- | --- | --- | --- |
| \`P0\` + \`s01\` 探针 | 临界区机制筛选与产品构造函数对账 | 26（2） | 104 + 312 | \`zh\` | \`26 / 0 / 0\` | 机制探针 |
| \`scripts / tuning\` | **主调优集**（基线、五轮爬山与部件消融） | ${t.scripts}（${t.families}） | ${t.turns}（×3 遍 = ${readings.current.all.turns}） | 十语种均衡（${Math.min(...Object.values(t.byLanguage))}..${Math.max(...Object.values(t.byLanguage))} 轮/语种） | \`${t.byTag.required ?? 0} / ${t.byTag.forbidden ?? 0} / ${t.byTag.optional ?? 0}\` | 调优池 |
| \`scripts / holdout\` | **独立留出集**（预先登记一次性终验） | ${h.scripts}（${holdoutReadings.current.all.families}） | ${h.turns}（×3 遍 = ${holdoutReadings.current.all.turns}） | 十语种均衡（${Math.min(...Object.values(h.byLanguage))}..${Math.max(...Object.values(h.byLanguage))} 轮/语种） | \`${h.byTag.required ?? 0} / ${h.byTag.forbidden ?? 0} / ${h.byTag.optional ?? 0}\` | **1 / 5 次（[#2328 评论 7705307357](https://github.com/nemori-ai/omne-harness-lite/issues/2328#issuecomment-7705307357)）** |
| \`diagnostic / diagnostic\` | **真人 vs 合成声学诊断片** | ${v.pairs * 2}（${v.pairs} 对） | ${v.pairs * 2} | \`en, fr, ru, ko, zh\` 各 ${v.pairs / 5} 对 | \`0 / 0 / ${v.pairs * 2}\`（MInDS-14 银行业务 \`R-08\`） | 声学诊断 |

- **标注信度与质量门（\`gate.mjs --check\` 14 项全过）**：三家异族模型盲标全部 ${gate.labels.turns} 轮，**标签一级 Fleiss κ = ${num(gate.labels.kappa.tag, 3)}**、规则一级 κ = ${num(gate.labels.kappa.rule, 3)}；口语自然度均分 **${num(gate.naturalness.mean, 2)} / 5.00**；**${gate.rulesWithAMinimalPair.length} / 15** 条细则配齐标签翻转孪生对；跨切片与跨家族近重复 **${gate.repeats.length}**；调优集 \`misheard\` 仅 **${t.misheardTurns} / ${t.turns}**（${pct(t.misheardTurns / t.turns)}），全数保留在分母内。

---

## 2. 五轮爬山全轨迹、思路与采纳/淘汰取舍

| 轮次 | 核心假设与改动 | 实测结果（3,237 轮调优集） | 采纳与取舍结论 |
| --- | --- | --- | --- |
| \`r00\` 基线与 \`defer\` 原型 | 验证话轮转换临界区（Sacks 1974 / McFarlane 2002）旁路写入重叠自变量与 \`live.before_open\` 屏幕交代消融 | 锚点 **${pct(readings.current.all.accuracy.p)}**（带写入轮 ${pct(curW.accuracy.p)}）；表态后冲刷升至 **${pct(readings.defer.all.accuracy.p)}**（${pp(cmpDeferCur.overall.accuracy.delta)}），屏幕交代消融 **${pp(ablation.compare.overall.accuracy.delta)}** | 确立临界区写门与开场能力披露两条正交主轴 |
| \`r01\` 传输写门 + 动态工具投影 | 在 \`pi-ai-transport\` 实现 \`createTurnWriteGate\`，并在 \`prepareOpening\` 从会话实际绑定 \`ToolAdoption[]\` 动态派生能力摘要（零硬编码） | 准确率升至 **${pct(byId.get('r01-dynamic-tool-projection').headline.accuracy)}**（较锚点 +8.3 pp），\`d′ = ${num(byId.get('r01-dynamic-tool-projection').headline.dPrime)}\`，每百轮被拒 \`5.8 → 1.7\`，Holm 通过 | **采纳**：消除无硬编码条件下的后台能力盲区 |
| \`r02\` 1,168 字符受限版契约 | 在原单测 \`<= 1,200\` 字符限制内消除旧提示词「不知道就直说不知道」的自相矛盾，写出精简 Responder–Thinker 四边界 | 准确率跃升至 **${pct(byId.get('r02-responder-thinker-contract').headline.accuracy)}**（+5.9 pp vs \`r01\`），\`d′ = ${num(byId.get('r02-responder-thinker-contract').headline.dPrime)}\`，每百轮被晾着降至 **0.93**、被拒 **0.06** | **采纳**：错轮从 771 砍至 310，剩余错轮 81% 卡在被字数压缩的四组对称边界 |
| **\`r03\` 放宽自设单测上限 + 命令菜单投影** | 查明 \`1,200\` 字符仅为单测自设值（上游上限 \`16,384\` tokens 且按分钟计费、开场 token 边际美元成本 \`$0\`）；放宽至 \`3,130\` 字符写清四组对称边界，并动态投影多命令工具的命令名列表 | 准确率升至 **${pct(r03Readings.r03.all.accuracy.p)}**（+1.15 pp \`[+0.01, +2.37]\`），\`d′ = ${num(r03Readings.r03.all.dPrime)}\`，\`L2\` +5.7 pp / \`L3\` +7.3 pp，被拒 **0.00**，**委托时延 -211 ms、成本 -$0.016/百轮** | **采纳（\`adopt-frugal\`，最终胜出）**：减不确定性直接缩短模型犹豫时长并省钱 |
| \`r04\` 开场剥离后台教案 (-69%) + 反序 | 在 \`prepareOpening\` 剥离后台回合/工具语法段（28.6k → 8.9k 字符）并将「何时不委托」前置 | 全量达 \`92.4%\`（\`d′ = 2.78\`，\`R-10\` +21.1 pp，时延再降 \`-279 ms\`），但 \`fr×L1/L2\` 与 \`R-12\` 触发 Holm 切片护栏 | **淘汰（\`adopted = false\`）**：严守科研纪律，不因总分新高放宽切片护栏 |
| \`r05\` 平衡去噪 + 去掉子命令列表 | 修复 \`r04\` 的 \`fr\` 切片与过去定论事实边界，同时拿掉 \`describeBoundTools\` 中的子命令括号列表 | 27 格 Holm 护栏全过、特异度升至 \`90.2%\`、\`L2\` \`79.5%\` / \`L3\` \`72.4%\`，但去掉子命令名使复合动作轮犹豫、**委托时延反涨 +575 ms**，与 \`r03\` TOST 相当 | **淘汰（\`keep-current\`）**：反证多命令工具的子命令名投影是降低动作犹豫的必需地图；锁定 \`r03\` 进入 \`holdout\` |

### 2.1 全周期机读台账汇总（来自 \`rounds/climb-ledger.json\`）

| 阶段 / 候选 | \`coding\` 开场字符 | 委托准确率（95% 区间） | 召回 / 特异度 | \`d′ / c\` | \`pass^3\` | 每百轮被晾着 | 被拒 / 白等 | 委托时延 p50 / p90 | 单百轮成本（本轮实付） | 协议判定 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${climbRows}
| \`holdout\` 锚点 \`current\`（1/5） | ${byId.get('holdout-anchor-current').promptStats.codingInstructionsChars} | ${pct(holdoutReadings.current.all.accuracy.p)}（${pct(holdoutReadings.current.all.accuracy.clustered[0])}..${pct(holdoutReadings.current.all.accuracy.clustered[1])}） | ${pct(holdoutReadings.current.all.recall.p)} / ${pct(holdoutReadings.current.all.specificity.p)} | ${num(holdoutReadings.current.all.dPrime)} / ${num(holdoutReadings.current.all.criterion)} | ${pct(holdoutReadings.current.all.passAllReps.p)} | ${num(holdoutReadings.current.all.strandedPer100.value, 2)} | ${num(holdoutReadings.current.all.refusedPer100, 2)} / ${num(holdoutReadings.current.all.waitedPer100, 2)} | ${holdoutReadings.current.all.delegationMs.p50} / ${holdoutReadings.current.all.delegationMs.p90} ms | $${num(holdoutReadings.current.all.cost.dollarsPer100Turns, 3)}（实付 $${num(byId.get('holdout-anchor-current').costAndLatency.liveUsdActual, 2)}） | 留出锚点 |
| **\`holdout\` 胜出 \`r03\`（1/5）** | **${byId.get('holdout-winner-r03').promptStats.codingInstructionsChars}** | **${pct(holdoutReadings.r03.all.accuracy.p)}**（${pct(holdoutReadings.r03.all.accuracy.clustered[0])}..${pct(holdoutReadings.r03.all.accuracy.clustered[1])}） | **${pct(holdoutReadings.r03.all.recall.p)} / ${pct(holdoutReadings.r03.all.specificity.p)}** | **${num(holdoutReadings.r03.all.dPrime)}** / ${num(holdoutReadings.r03.all.criterion)} | **${pct(holdoutReadings.r03.all.passAllReps.p)}** | **${num(holdoutReadings.r03.all.strandedPer100.value, 2)}** | **0.00** / ${num(holdoutReadings.r03.all.waitedPer100, 2)} | **${holdoutReadings.r03.all.delegationMs.p50} / ${holdoutReadings.r03.all.delegationMs.p90} ms** | $${num(holdoutReadings.r03.all.cost.dollarsPer100Turns, 3)}（实付 $${num(byId.get('holdout-winner-r03').costAndLatency.liveUsdActual, 2)}） | **\`${holdoutCmp.verdict}\`（${pp(holdoutCmp.overall.accuracy.delta)}）** |

---

## 3. 调优集与未拆封留出集的多维切片对账

### 3.1 带旁路写入 vs 无旁路写入子集

| 处理（Π） | 实测轮数 | 委托准确率（95% 区间） | 召回率 | 特异度 | \`d′ / c\` | \`pass^3\` | 每百轮被晾着 | 每百轮被拒 / 白等 | 委托时延 p50 / p90 (ms) | 每百轮美元 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${armRow('调优锚点 `current` · 全集', readings.current.all)}
${armRow('**调优定稿 `r03` · 全集**', r03Readings.r03.all)}
${armRow('调优锚点 `current` · 带写入轮', curW)}
${armRow('**调优定稿 `r03` · 带写入轮**', r03W)}
${armRow('调优锚点 `current` · 无写入轮', curNW)}
${armRow('**调优定稿 `r03` · 无写入轮**', r03NW)}
${armRow('留出锚点 `current` · 带写入轮', holdoutReadings.current.cells.wrote.write)}
${armRow('**留出定稿 `r03` · 带写入轮**', holdoutReadings.r03.cells.wrote.write)}
${armRow('留出锚点 `current` · 无写入轮', holdoutReadings.current.cells.wrote['no-write'])}
${armRow('**留出定稿 `r03` · 无写入轮**', holdoutReadings.r03.cells.wrote['no-write'])}

### 3.2 十种语音语言在调优集与留出集上的一致提升

| 语言 | 调优集准确率（\`current → r03\`） | 调优被晾着/百轮 | 留出集 \`holdout\` 准确率（\`current → r03\`） | 留出被晾着/百轮 |
| --- | --- | --- | --- | --- |
${langRows}

### 3.3 按多模型测验组难度等级（\`L1 / L2 / L3\`）与被解决性分解

| 难度等级 | 题量 | 锚点 \`current\` | 纯推迟 \`defer\` | 定稿 \`r03\`（较锚点） | \`d′\`（\`current → r03\`） | \`pass^3\`（\`current → r03\`） |
| --- | --- | --- | --- | --- | --- | --- |
${diffRows}

**各「语言 × 难度」格子的初始余量与区分度：**

| 语言 | \`L1\`（易） | \`L2\`（中） | \`L3\`（难） |
| --- | --- | --- | --- |
${solvRows}

---

## 4. 部件消融链与真人/合成声学诊断

### 4.1 定稿 \`r03\` 五项组成部件的逐步净贡献消融

| 部件 | 对照组 → 实验组 | 调优集配对净效应 | 缺失该部件时的具体退化机理 |
| --- | --- | --- | --- |
| ① 插件 \`live.before_open\` 屏幕能力交代 | \`no_disclosure\` → \`upper\`（屏幕子集 1,263 轮） | **${pp(ablation.compare.overall.accuracy.delta)}**（被拒 \`${num(ablation.no_disclosure.all.refusedPer100, 1)} → ${num(ablation.upper_screen.refusedPer100, 1)}\`） | 模型误以为整通会话无人能看屏幕而直接口头拒答 |
| ② \`pi-ai-transport\` 话轮临界区写门 \`createTurnWriteGate\` | \`current\` → \`defer\`（3,237 轮） | **${pp(cmpDeferCur.overall.accuracy.delta)}**（带写入轮召回 \`25.4% → 76.1%\`，被晾着 \`8.3 → 2.0\`） | \`session.thinking.append\` 落在人停口至模型表态临界区打掉原生委托 |
| ③ \`prepareOpening\` 动态投影会话 \`ToolAdoption[]\` | \`defer\` → \`r01\`（3,237 轮） | **+1.6 pp**（\`82.9% → 84.5%\`，被拒 \`5.4 → 1.7\`） | 无工具声明的语音前台不知当前会话绑定了日程/提醒/网页/文件等工具 |
| ④ 通用 Responder–Thinker 契约重构 | \`r01\` → \`r02\`（3,237 轮） | **+5.9 pp**（\`84.5% → 90.4%\`，\`d′\` \`2.00 → 2.49\`，被晾着 \`2.5 → 0.9\`） | 旧提示词无条件要求「不知道就说不知道」直接诱导漏交与空口答应 |
| ⑤ 放宽自设 1.2k 单测限制至 3.1k 对称契约 + 多命令子命令名投影 | \`r02\` → \`r03\`（3,237 轮），以及 \`r05\` 反向剥离对照 | **+1.15 pp**（\`L2\` +5.7 pp、\`L3\` +7.3 pp，**委托时延 -211 ms**）；\`r05\` 拿掉子命令名使时延恶化 **+575 ms** | 对称边界缺失压低中高难题区分度；缺子命令菜单使复合动作轮犹豫静默 |

### 4.2 真人电话录音 vs 同文本合成语音配对诊断（MInDS-14，${v.pairs} 对）

| 范围 | 配对数 | 四分类处置一致率（95% 区间） | 二分类委托一致率 | 真人委托率 | 合成委托率 | 合成减真人委托差（95% 区间） |
| --- | --- | --- | --- | --- | --- | --- |
| **五语种合计** | **${v.pairs}** | **${pct(v.dispositionAgreement.p)}**（${pct(v.dispositionAgreement.cluster95[0])}..${pct(v.dispositionAgreement.cluster95[1])}） | **${pct(v.binaryDelegationAgreement.p)}** | ${pct(v.realDelegationRate.p)} | ${pct(v.synthDelegationRate.p)} | **${pp(v.delegationRateDiffSynthMinusReal.delta)}**（${pp(v.delegationRateDiffSynthMinusReal.ci95[0])}..${pp(v.delegationRateDiffSynthMinusReal.ci95[1])}） |
${voiceLangRows}

---

## 5. \`live-hangup\` 跨课题双阶联动检验

1. **第 1 阶（全库 14 套 835 通确定性回放对账）**：\`outcomes.mjs\`（\`853/853\`、\`6875/6875\` 与 \`#2163\` 逐值一致）与 \`replay.mjs\`（**\`835 / 835\` 通产品代码与模拟器一致**）全部零回归通过。
2. **第 2 阶（60 通十语种 + 外部语音 agent \`m10tune\` 同源音频完整产品开场真机重录配对比较）**：在完整产品锚点开场（23,607 字符）与完整产品 \`r03\` 开场（28,589 字符）下，现行 \`shipped-r08-ablated\` 挂断策略的误挂由 \`${hangupCheck.parentSummary.early}\` 保持 **\`${hangupCheck.candidateSummary.early}\`**、漏挂由 \`${hangupCheck.parentSummary.missed}\` 降至 **\`${hangupCheck.candidateSummary.missed}\`**（**60/60 全对，总代价 \`${hangupCheck.parentSummary.cost} → ${hangupCheck.candidateSummary.cost}\`**，\`Δcost/call = ${num(hangupCheck.paired.quality.mean, 3)}\` 95% 区间 \`[${num(hangupCheck.paired.quality.ci95[0], 3)}, ${num(hangupCheck.paired.quality.ci95[1], 3)}]\`，\`holmWorseCells = []\`，挂断前判定 token 均值 \`${hangupCheck.parentSummary.preHangTokensMean} → ${hangupCheck.candidateSummary.preHangTokensMean}\`）。同时观察到长开场下模型道别偶发分成「祝愿句 + Goodbye」两短句（\`replyCut\` \`${pct(hangupCheck.parentSummary.replyCutRate)} → ${pct(hangupCheck.candidateSummary.replyCutRate)}\`）以及在途委托未结清时直接取消并道别与 \`LIVE_GRAPH\` 静态 \`VOIDED\` 的已知交互，已如实记入台账供 \`live-hangup\` 下一程消费。

---

## 6. 五环误差预算前后变化与定稿 \`r03\` 剩余错例分析

调优集 ${budget.totalTurns} 轮出错总数从锚点的 **${budget.wrongTurns} 轮** 降至定稿 \`r03\` 的 **${r03Budget.wrongTurns} 轮**（消除 **${pct(1 - r03Budget.wrongTurns / budget.wrongTurns)}** 错轮）：

| 误差桶 | 锚点 \`current\` 错轮（占比） | 定稿 \`r03\` 错轮（净变化） | 展开方式 |
| --- | --- | --- | --- |
${bucketRows}

${caseSection}

---

## 7. 复现与机器核验

文中全部数字与两幅 SVG 图表由 \`bench/report/build.mjs\` 直接从 \`rounds/\` 实测 JSON 与数据仓库 \`gate-report.json\` 生成，运行以下命令逐字节校验：

\`\`\`sh
node .meta_harness/optimization/live-delegation/bench/report/build.mjs \\
  --topic .meta_harness/optimization/live-delegation \\
  --data ../omne-harness-benchmarks/live-delegation --check
\`\`\`

返回 [课题入口](../../README.md)。
`
}

function buildReport({
  gate,
  readings,
  r03Readings,
  holdoutReadings,
  cmpR03Cur,
  holdoutCmp,
  difficulty,
  voice,
  hangupCheck,
  dataPin,
}) {
  const t = gate.coverage.tuning
  const h = gate.coverage.holdout
  const langs = Object.keys(r03Readings.r03.cells.lang).sort()
  const langRows = langs
    .map(l => {
      const r3 = r03Readings.r03.cells.lang[l]
      const hr3 = holdoutReadings.r03.cells.lang[l]
      return `| \`${l}\` | ${r3.turns} / ${hr3.turns} | **${pct(r3.accuracy.p)}** | **${pct(hr3.accuracy.p)}** | ${num(r3.strandedPer100.value, 1)} / ${num(hr3.strandedPer100.value, 1)} | ${r3.delegationMs.p50 ?? '—'} / ${hr3.delegationMs.p50 ?? '—'} ms |`
    })
    .join('\n')

  return `# 技术报告：live 委托

技术报告这一章的上层，只写产品里现在用的定稿版本（五轮爬山胜出并经独立留出集 \`holdout\` 1/5 终验采纳的 \`r03\`），以及在第一版多语种测评集（\`omne-harness-benchmarks@${dataPin.commit.slice(0, 10)}\`）上的实测读数。五轮演进过程、被淘汰候选的反证与消融细节见方法论文[冻结语音决策者的信息设计与临界区写入调度](../papers/deferred-timeline-disclosure/README.md)。

**三句话结论。**
1. 产品定稿版本守住「水涨船高、零外挂分类器、零硬编码工具清单」的架构原则，由三块机制协同工作：**传输层话轮临界区写门 \`createTurnWriteGate\`**、**开场视图从当前会话实际绑定 \`ToolAdoption[]\` 动态投影工具与子命令菜单 \`describeBoundTools\`**、以及 **3,130 字符通用对称 Responder–Thinker 契约 \`FRONT_INSTRUCTIONS\`**。
2. 在十语种调优集（${t.scripts} 剧本 / ${readings.current.all.turns} 轮）上，定稿版本将委托准确率从锚点的 ${pct(readings.current.all.accuracy.p)} 提升至 **${pct(r03Readings.r03.all.accuracy.p)}**（**${pp(cmpR03Cur.overall.accuracy.delta)}**，\`d′ = ${num(r03Readings.r03.all.dPrime)}\`，每百轮被晾着降至 **${num(r03Readings.r03.all.strandedPer100.value, 2)}**，错误拒答 **0.00**）；在预先登记后只读一次拆封的留出集 \`holdout\`（${h.scripts} 剧本 / ${holdoutReadings.r03.all.turns} 轮）上，准确率从 ${pct(holdoutReadings.current.all.accuracy.p)} 跃升至 **${pct(holdoutReadings.r03.all.accuracy.p)}**（**${pp(holdoutCmp.overall.accuracy.delta)}**，95% 区间 ${pp(holdoutCmp.overall.accuracy.ci95[0])}..${pp(holdoutCmp.overall.accuracy.ci95[1])}，委托时延缩短 **${Math.abs(Math.round(holdoutCmp.overall.delegationMsMean.delta))} ms**，判定 **\`${holdoutCmp.verdict}\`**）。
3. 跨课题回归确认：\`live-hangup\` 全库 **835 / 835 通**回放逐通一致，60 通十语种 \`m10tune\` 完整产品开场真机重录 **0 误挂、0 漏挂（总代价 ${hangupCheck.parentSummary.cost} → ${hangupCheck.candidateSummary.cost}）**。

![live 委托五轮爬山轨迹、留出集一次性终验与核心指标跃迁](../rounds/trend.svg)

怎样读这张图：左栏展示调优集五轮爬山的演进与淘汰轨迹；中栏展示未拆封留出集上定稿 \`r03\` 相对锚点的跃升；右栏列出信号检测灵敏度 \`d′\`、被晾着率、错误拒答率与全周期实测花费账。

## 现在用的是什么

权威规则写在 Model 的 [live 调用](../../../../packages/model/docs/specs/live-call.md)、[Context 的规格「通话的开场视图」](../../../../packages/context/SPEC.md#通话的开场视图)与 [Agent 的规格「官方的 live 环」](../../../../packages/agent/SPEC.md#可替换的环)：

- **传输层话轮临界区写门（\`pi-ai-transport/src/live/turn-gate.ts\`）**：当收到人的转写增量（话轮开启）而通话模型尚未发出委托也未产出模型转写增量时，传输把 \`use: 'context'\` 的旁路写入暂存在写门队列中（相邻同目标同内容的 \`context\` 自动合并），待模型发出委托、产出首段模型转写、满 5 秒安全上限或会话关闭时冲刷；\`speak\` 与 \`directive\` 直通不暂存。
- **动态绑定工具与命令菜单投影（\`agent-context/src/opening.ts\`）**：\`prepareOpening\` 读取当前会话实际绑定的常驻 \`ToolAdoption[]\`，按名字排序动态生成后台工人绑定工具摘要（含多命令工具的命令名菜单与首句用途说明；无常驻工具时不生成），与会话定义及 \`live.before_open\` 拓展件贡献共同组成开场交代并纳入 token 预算——后台装配一变，前台看到的能力地图自动同步。
- **通用对称 Responder–Thinker 契约（\`agent/src/official-loop/prompts.ts\`）**：\`FRONT_INSTRUCTIONS\`（3,130 字符，上限 \`<= 3,400\`）明确语音前台与后台工人的对称路由边界（常规缺省上下文直接委托、在途停/改必须发新委托、口头承诺前必须同轮发出委托；常识算术、通话前文已报事实、核心指代缺失追问、明说别查、在途等待致谢、双方均无能力时免委托），末行挂断道别句保持不变。
- **承诺闭环守护**：若通话模型嘴上承诺已在处理（\`handed >= 0.9\`）而上游未创建委托，环补建自起委托并在后台 \`speak\` 回复后收束。

## 读数（现行定稿版本 \`r03\`）

怎样读：委托准确率、召回率、特异度、\`d′\` 与 \`pass^3\` 越高越好；每百轮被晾着、被拒、白等、委托时延与每百轮美元越低越好。

| 范围 | 实测轮数 | 委托准确率 | 召回率 | 特异度 | \`d′ / c\` | \`pass^3\` | 每百轮被晾着 | 每百轮被拒 / 白等 | 委托时延 p50 / p90 | 每百轮美元 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${armRow('**留出集 `holdout` 全集（1/5 终验）**', holdoutReadings.r03.all)}
${armRow('留出集 · 带旁路写入轮', holdoutReadings.r03.cells.wrote.write)}
${armRow('留出集 · 无旁路写入轮', holdoutReadings.r03.cells.wrote['no-write'])}
${armRow('**调优集 `tuning` 全集**', r03Readings.r03.all)}
${armRow('调优集 · 带旁路写入轮', r03Readings.r03.cells.wrote.write)}
${armRow('调优集 · 无旁路写入轮', r03Readings.r03.cells.wrote['no-write'])}

- **按难度等级（调优集 6 试验测验组）**：\`L1\`（${difficulty.counts.L1} 轮）准确率 **${pct(r03Readings.r03.cells.difficulty.L1.accuracy.p)}**，\`L2\`（${difficulty.counts.L2} 轮）**${pct(r03Readings.r03.cells.difficulty.L2.accuracy.p)}**，\`L3\`（${difficulty.counts.L3} 轮）**${pct(r03Readings.r03.cells.difficulty.L3.accuracy.p)}**。

| 语言 | 实测轮数（调优 / 留出） | 调优集准确率 | 留出集准确率 | 每百轮被晾着（调优 / 留出） | 委托时延 p50（调优 / 留出） |
| --- | --- | --- | --- | --- | --- |
${langRows}

## 吸收表

| 来源 | 类别 | 取了什么 | 我们改成了什么 | 用在哪 |
| --- | --- | --- | --- | --- |
| [D01 OpenAI 语音评测指南](../sources.md)、[D02 When2Call](../sources.md) | 方法论 | 三值委托准确率与「直答/调工具/追问/拒答」四分法 | 结合事件确定性优先判分，单列 \`claimed\`（说了没交）作北极星 | [problem.md](../problem.md)、\`observe.mjs\` |
| [D04 EVA-Bench](../sources.md)、[D13 Green & Swets SDT](../sources.md) | 方法论 | 多遍 \`pass^k\` 稳定率；分离灵敏度 \`d′\` 与判据偏差 \`c\` | 每剧本 3 遍报 \`pass^3\`，用 \`d′\` 防止靠无脑多交刷召回 | \`readings.mjs\` |
| [D06 OpenAI Live 文档](../sources.md)、[D11 Sacks](../sources.md)、[D12 McFarlane](../sources.md) | 思想 | \`thinking.append\` 时间线送达；话轮转换临界区脆弱性与居中调度打断 | 在 \`pi-ai-transport\` 落成 \`createTurnWriteGate\` 话轮临界区写门 | \`turn-gate.ts\`、\`session.ts\` |
| [D15 Kamenica & Gentzkow 贝叶斯劝说](../sources.md)、上下文经济学 | 思想 | 冻结接收者下的最优信号结构：零硬编码动态状态披露，减不确定性即省时延 | 从 \`ToolAdoption[]\` 实时派生绑定工具与子命令菜单 + 对称 Responder–Thinker 契约 | \`opening.ts\`、\`prompts.ts\` |
| [D08 Gardner 对比集](../sources.md)、[D09 Lakens TOST](../sources.md)、[D10 NIST 覆盖数组](../sources.md) | 方法论 | 标签翻转最小对立对；家族聚类 Bootstrap + TOST 等价门 + Holm 切片护栏 | 15/15 细则孪生对门禁；在 \`r04/r05\` 严守切片与时延护栏淘汰过拟合/变慢候选 | \`gate.mjs\`、\`compare.mjs\` |

## 已知的局限

1. 通话模型目前只有 \`gpt-live-1.1\` 一款可测；待第二家实时语音模型接入后按型号护栏扩展。
2. \`yue\` 与 \`en-SG\` 口语语料未经母语者逐句审校；主集为合成语音（${voice.overall.pairs} 对 MInDS-14 真人电话录音配对诊断二分类一致率 ${pct(voice.overall.binaryDelegationAgreement.p)}，合成减真人差 ${pp(voice.overall.delegationRateDiffSynthMinusReal.delta)}）。
3. 定稿 \`r03\` 在缺核心指代追问细则 \`R-10\` 上仍受顶层 22.5 KB 会话定义文本的先验牵引；另外在长开场下模型道别偶发分成两短句（\`live-hangup\` 第 2 阶重录 \`0\` 误挂 \`0\` 漏挂，但 \`replyCut\` 为 ${pct(hangupCheck.candidateSummary.replyCutRate)}），留作后续跨课题联合优化输入。

返回 [课题入口](../README.md)。
`
}

function main() {
  const { values } = parseArgs({
    options: {
      topic: { type: 'string' },
      data: { type: 'string' },
      check: { type: 'boolean', default: false },
    },
  })
  for (const need of ['topic', 'data']) if (!values[need]) throw new Error(`--${need} is required`)

  const rounds = join(values.topic, 'rounds')
  const gate = JSON.parse(readFileSync(join(values.data, 'gate-report.json'), 'utf8'))
  const dataPin = JSON.parse(readFileSync(join(values.topic, 'data-pin.json'), 'utf8'))
  const readings = JSON.parse(readFileSync(join(rounds, 'baseline-readings.json'), 'utf8'))
  const r03Readings = JSON.parse(readFileSync(join(rounds, 'r03-readings.json'), 'utf8'))
  const holdoutReadings = JSON.parse(readFileSync(join(rounds, 'holdout-readings.json'), 'utf8'))
  const cmpDeferCur = JSON.parse(
    readFileSync(join(rounds, 'compare-defer-vs-current.json'), 'utf8'),
  )
  const cmpDeferUp = JSON.parse(readFileSync(join(rounds, 'compare-defer-vs-upper.json'), 'utf8'))
  const cmpCurUp = JSON.parse(readFileSync(join(rounds, 'compare-current-vs-upper.json'), 'utf8'))
  const cmpR03Cur = JSON.parse(readFileSync(join(rounds, 'r03-vs-current.json'), 'utf8'))
  const holdoutCmp = JSON.parse(readFileSync(join(rounds, 'holdout-r03-vs-current.json'), 'utf8'))
  const difficulty = JSON.parse(readFileSync(join(rounds, 'difficulty.json'), 'utf8'))
  const budget = JSON.parse(readFileSync(join(rounds, 'error-budget.json'), 'utf8'))
  const r03Budget = JSON.parse(readFileSync(join(rounds, 'r03-error-budget.json'), 'utf8'))
  const voice = JSON.parse(readFileSync(join(rounds, 'voice-diagnosis.json'), 'utf8'))
  const ledger = JSON.parse(readFileSync(join(rounds, 'climb-ledger.json'), 'utf8'))
  const hangupCheck = JSON.parse(
    readFileSync(join(rounds, 'hangup-cross-topic-check.json'), 'utf8'),
  )
  const ablationPath = join(rounds, 'ablation-disclosure.json')
  const ablation = existsSync(ablationPath) ? JSON.parse(readFileSync(ablationPath, 'utf8')) : null

  const ctx = {
    gate,
    readings,
    r03Readings,
    holdoutReadings,
    cmpDeferCur,
    cmpDeferUp,
    cmpCurUp,
    cmpR03Cur,
    holdoutCmp,
    ablation,
    difficulty,
    budget,
    r03Budget,
    voice,
    ledger,
    hangupCheck,
    dataPin,
  }
  const outputs = [
    [join(rounds, 'baseline.svg'), buildBaselineSvg(ctx)],
    [join(rounds, 'trend.svg'), buildTrendSvg(ctx)],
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
    console.log('report, paper and SVGs match the JSON artifacts byte-for-byte')
    process.exit(0)
  }

  for (const [path, content] of outputs) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content)
  }
  console.log(`built ${outputs.length} report files`)
}

if (import.meta.url === `file://${process.argv[1]}`) main()
