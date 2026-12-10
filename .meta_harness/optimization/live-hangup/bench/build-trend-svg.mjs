import { readFileSync, writeFileSync } from 'node:fs'
import { calls as CORE434_CALLS } from './data.mjs'
import { SPLITS, readingsOf } from './readings.mjs'
import ANCHOR from './candidates/anchor.mjs'
import r01 from './candidates/r01-syntax-silence.mjs'
import r02a from './candidates/r02a-merged-guards.mjs'
import v2 from './candidates/shipped-r02-ablated.mjs'
import r04 from './candidates/r04-calibrated-triggers.mjs'
import r06 from './candidates/r06-async-phase-tracker.mjs'
import r07 from './candidates/r07-parallel-silence-judge.mjs'
import r08a from './candidates/r08a-guardless-coarse.mjs'
import r08 from './candidates/r08-frugal-hybrid-state-machine.mjs'
import v3 from './candidates/shipped-r08-ablated.mjs'

const here = p => new URL(p, import.meta.url)
const readJson = p => JSON.parse(readFileSync(here(p), 'utf8'))
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Register exact 434-call #2163 historical core so all 16 rounds share an unbroken common ruler
SPLITS.core434 = CORE434_CALLS

const S2163 = readJson('../rounds/2163/summary.json')
const DIFF0 = readJson('../data/difficulty.json')
const DIFF1 = readJson('../data/difficulty-adopted.json')
const DIFF2 = readJson('../data/difficulty-adopted-v3.json')
const R03 = readJson('../rounds/2026-12-10-panqiwei-r03-eager-front-ab.json')
const R05 = readJson('../rounds/2026-12-10-panqiwei-r05-subtopic-guarded-front.json')
const FRESH2 = readJson('../rounds/2026-12-10-panqiwei-m10fresh2-confirmation.json')
const V3_READINGS = readJson('../rounds/shipped-v3-readings.json')

const coreOf = rule => readingsOf(rule, 'core434').all
const tuneOf = rule => readingsOf(rule, 'tuning').all

const C434 = {
  anchor: coreOf(ANCHOR),
  r01: coreOf(r01),
  r02a: coreOf(r02a),
  v2: coreOf(v2),
  r04: coreOf(r04),
  r06: coreOf(r06),
  r07: coreOf(r07),
  r08a: coreOf(r08a),
  r08: coreOf(r08),
  v3: coreOf(v3),
}

const T595 = {
  anchor: tuneOf(ANCHOR),
  r01: tuneOf(r01),
  r02a: tuneOf(r02a),
  v2: tuneOf(v2),
  r04: tuneOf(r04),
  r06: tuneOf(r06),
  r07: tuneOf(r07),
  r08a: tuneOf(r08a),
  r08: tuneOf(r08),
  v3: tuneOf(v3),
}

const freshAnchor = readingsOf(ANCHOR, 'fresh').all
const freshV2 = FRESH2.readings.parent.all
const freshV3 = V3_READINGS.fresh.all

// Cross-check continuity between #2163 r6 and #2222 Anchor on the 434-call core
if (S2163.rules.r6.all.cost !== C434.anchor.algorithm.cost) {
  throw new Error(
    `434-call continuity mismatch: #2163 r6=${S2163.rules.r6.all.cost} vs Anchor=${C434.anchor.algorithm.cost}`,
  )
}
if (T595.v3.algorithm.cost !== V3_READINGS.tuning.all.algorithm.cost) {
  throw new Error(
    `595-call tuning cost mismatch: ${T595.v3.algorithm.cost} vs ${V3_READINGS.tuning.all.algorithm.cost}`,
  )
}

const H = S2163.rules

// All 17 X-axis checkpoints: Start (v0) + #2163 Rounds 1..8 (v1) + #2222 Rounds 1..8 (v2 -> v3)
const SLOTS = [
  { x: 0, label: '起点 v0', sub: '两路配对' },
  { x: 1, label: '2163·R1', sub: '拆题+压2s' },
  { x: 2, label: 'R2', sub: '修 asks' },
  { x: 3, label: 'R3', sub: '道别补救' },
  { x: 4, label: 'R4', sub: '收尾交换' },
  { x: 5, label: 'R5', sub: '初试done' },
  { x: 6, label: 'R6', sub: '2s一口钟' },
  { x: 7, label: 'R7', sub: '收尾交代' },
  { x: 8, label: 'R8·v1 ★', sub: '锚点定稿' },
  { x: 9, label: '2222·R1', sub: '标点分档' },
  { x: 10, label: 'R2·v2 ★', sub: '双序收尾' },
  { x: 11, label: 'R3', sub: '催道别' },
  { x: 12, label: 'R4', sub: '硬放宽' },
  { x: 13, label: 'R5', sub: '防子题' },
  { x: 14, label: 'R6', sub: '轮次态' },
  { x: 15, label: 'R7', sub: '看上文' },
  { x: 16, label: 'R8·v3 ★', sub: '减题定稿' },
]

// Continuous 16-round spine on the 434-call common core
const CORE434_SPINE = [
  {
    slot: 0,
    cost: H.start.all.cost,
    p50: H.start.all.p50,
    early: H.start.all.early,
    missed: H.start.all.missed,
    star: false,
    name: 'v0 起点（end_call + farewell）',
  },
  {
    slot: 1,
    cost: H.r1.all.cost,
    p50: H.r1.all.p50,
    early: H.r1.all.early,
    missed: H.r1.all.missed,
    star: false,
    name: '#2163 R1 拆六题 + 压两段静默（多轮误挂暴露）',
  },
  {
    slot: 2,
    cost: H.r2.all.cost,
    p50: H.r2.all.p50,
    early: H.r2.all.early,
    missed: H.r2.all.missed,
    star: false,
    name: '#2163 R2 修 asks 措辞',
  },
  {
    slot: 3,
    cost: H.r3.all.cost,
    p50: H.r3.all.p50,
    early: H.r3.all.early,
    missed: H.r3.all.missed,
    star: false,
    name: '#2163 R3 助手道别补救',
  },
  {
    slot: 4,
    cost: H.r4.all.cost,
    p50: H.r4.all.p50,
    early: H.r4.all.early,
    missed: H.r4.all.missed,
    star: false,
    name: '#2163 R4 双人收尾交换',
  },
  {
    slot: 6,
    cost: H.r6.all.cost,
    p50: H.r6.all.p50,
    early: H.r6.all.early,
    missed: H.r6.all.missed,
    star: false,
    name: '#2163 R6 合成 2.0s 一口静默钟',
  },
  {
    slot: 7,
    cost: H.r6.all.cost,
    p50: H.r6.all.p50,
    early: H.r6.all.early,
    missed: H.r6.all.missed,
    star: false,
    name: `#2163 R7 加保守收尾交代（32 剧本对照漏挂 ${S2163.round7.off.missed}→${S2163.round7.on.missed}）`,
  },
  {
    slot: 8,
    cost: C434.anchor.algorithm.cost,
    p50: C434.anchor.latency.deadAirMsP50,
    early: C434.anchor.algorithm.early,
    missed: C434.anchor.algorithm.missed,
    star: true,
    name: 'v1 锚点定稿（#2163 收官 / PR #2191）',
  },
  {
    slot: 9,
    cost: C434.r01.algorithm.cost,
    p50: C434.r01.latency.deadAirMsP50,
    early: C434.r01.algorithm.early,
    missed: C434.r01.algorithm.missed,
    star: false,
    name: '#2222 R1 1.6/1.85s 标点分档静默钟',
  },
  {
    slot: 10,
    cost: C434.v2.algorithm.cost,
    p50: C434.v2.latency.deadAirMsP50,
    early: C434.v2.algorithm.early,
    missed: C434.v2.algorithm.missed,
    star: true,
    name: 'v2 首程定稿（双序收尾 / PR #2246）',
  },
  {
    slot: 14,
    cost: C434.r06.algorithm.cost,
    p50: C434.r06.latency.deadAirMsP50,
    early: C434.r06.algorithm.early,
    missed: C434.r06.algorithm.missed,
    star: false,
    name: '#2222 R6 助手轮次落定 decide 阶段追踪',
  },
  {
    slot: 15,
    cost: C434.r07.algorithm.cost,
    p50: C434.r07.latency.deadAirMsP50,
    early: C434.r07.algorithm.early,
    missed: C434.r07.algorithm.missed,
    star: false,
    name: '#2222 R7 静默期并发 decide 合看上文',
  },
  {
    slot: 16,
    cost: C434.v3.algorithm.cost,
    p50: C434.v3.latency.deadAirMsP50,
    early: C434.v3.algorithm.early,
    missed: C434.v3.algorithm.missed,
    star: true,
    name: 'v3 现行定稿（5+1 流式减题 + 静默期 decide + 1.6/1.85s 静默）',
  },
]

// Expanded 595-call 10-language + external-agent tuning pool spine (#2222 v1 -> v3)
const TUNE595_SPINE = [
  { slot: 8, key: 'anchor', r: T595.anchor, star: true, name: 'v1 锚点在 595 通十语种池' },
  { slot: 9, key: 'r01', r: T595.r01, star: false, name: '#2222 R1 标点静默钟（595 通）' },
  { slot: 10, key: 'v2', r: T595.v2, star: true, name: 'v2 首程定稿（595 通）' },
  { slot: 14, key: 'r06', r: T595.r06, star: false, name: '#2222 R6 轮次阶段（595 通）' },
  { slot: 15, key: 'r07', r: T595.r07, star: false, name: '#2222 R7 静默期 decide（595 通）' },
  { slot: 16, key: 'v3', r: T595.v3, star: true, name: 'v3 现行定稿（595 通）' },
]

function crossMark(cx, cy, size, title) {
  const s = size
  return `<g class="rej-mark"><title>${esc(title)}</title><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(s + 2.4).toFixed(1)}" class="rej-ring"/><path d="M ${(cx - s).toFixed(1)} ${(cy - s).toFixed(1)} L ${(cx + s).toFixed(1)} ${(cy + s).toFixed(1)} M ${(cx - s).toFixed(1)} ${(cy + s).toFixed(1)} L ${(cx + s).toFixed(1)} ${(cy - s).toFixed(1)}" class="rej-x"/></g>`
}

function buildHeroCostPanel() {
  const x0 = 56
  const x1 = 934
  const y0 = 152
  const y1 = 316
  const minY = 36
  const maxY = 285
  const sx = slot => x0 + (slot / 16) * (x1 - x0)
  const sy = val => y1 - ((val - minY) / (maxY - minY)) * (y1 - y0)

  const parts = []
  parts.push(`<rect x="20" y="84" width="940" height="278" rx="8" class="card"/>`)
  parts.push(
    `<text x="36" y="106" class="p-title">1. 十六轮全历史错误总代价演进（10 × 误挂 + 漏挂，越低越好）</text>`,
  )
  parts.push(
    `<text x="36" y="122" class="p-sub">蓝线以同一批 434 通核心录音贯穿三代十六轮（207 → 72，累计降 65.2%）；绿线展示 #2222 扩入十语种与外部语音后的 595 通调优池（177 → 105，降 40.7%）</text>`,
  )

  // Three era pills above plot grid (y = 130..147)
  const e1End = sx(8.42)
  const e2End = sx(11.45)
  parts.push(
    `<rect x="${x0 - 8}" y="130" width="${(e1End - (x0 - 8) - 3).toFixed(1)}" height="17" rx="4" class="phase1-pill"/>`,
  )
  parts.push(
    `<text x="${((x0 - 8 + e1End - 3) / 2).toFixed(1)}" y="142" text-anchor="middle" class="phase-lbl">第一代（卡 #2154 / #2163 第 1–8 轮）：拆题 → 收尾交换 + 2s 一口钟</text>`,
  )

  parts.push(
    `<rect x="${(e1End + 1).toFixed(1)}" y="130" width="${(e2End - e1End - 4).toFixed(1)}" height="17" rx="4" class="phase2-pill"/>`,
  )
  parts.push(
    `<text x="${((e1End + e2End) / 2).toFixed(1)}" y="142" text-anchor="middle" class="phase-lbl-2">第二代（#2222 R1–R3）：双序 v2</text>`,
  )

  parts.push(
    `<rect x="${(e2End + 1).toFixed(1)}" y="130" width="${(x1 + 12 - e2End - 1).toFixed(1)}" height="17" rx="4" class="phase3-pill"/>`,
  )
  parts.push(
    `<text x="${((e2End + 1 + x1 + 12) / 2).toFixed(1)}" y="142" text-anchor="middle" class="phase-lbl-2">第三代（#2222 R4–R8）：静默期看上文 v3</text>`,
  )

  // Subtle background shading for Era 2 and Era 3
  parts.push(
    `<rect x="${(e1End + 1).toFixed(1)}" y="${y0}" width="${(e2End - e1End - 4).toFixed(1)}" height="${y1 - y0}" rx="4" class="phase2-band"/>`,
  )
  parts.push(
    `<rect x="${(e2End + 1).toFixed(1)}" y="${y0}" width="${(x1 + 12 - e2End - 1).toFixed(1)}" height="${y1 - y0}" rx="4" class="phase3-band"/>`,
  )

  for (const tick of [100, 150, 200, 250]) {
    const y = sy(tick)
    parts.push(
      `<line x1="${x0}" x2="${x1}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="grid"/>`,
    )
    parts.push(
      `<text x="${x0 - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="tick">${tick}</text>`,
    )
  }

  // Falsified attempts across ALL 16 rounds:
  // (a) #2163 R5 (slot 5) & R8 (slot 8): single-turn done twice returned 0 gain on unseen confirmation sets
  const yR4_2163 = sy(H.r4.all.cost)
  parts.push(
    `<line x1="${sx(4).toFixed(1)}" y1="${yR4_2163.toFixed(1)}" x2="${sx(5).toFixed(1)}" y2="${(yR4_2163 - 20).toFixed(1)}" class="rej-branch"/>`,
  )
  parts.push(
    crossMark(sx(5), yR4_2163 - 20, 3.4, '#2163 R5 初试 done（16 通新录确认多挂对 0 通，未采纳）'),
  )
  parts.push(
    `<text x="${sx(5).toFixed(1)}" y="${(yR4_2163 - 30).toFixed(1)}" text-anchor="middle" class="val-muted">R5 初试done(+0)</text>`,
  )

  const yR7_2163 = sy(H.r6.all.cost)
  parts.push(
    `<line x1="${sx(7).toFixed(1)}" y1="${yR7_2163.toFixed(1)}" x2="${sx(8).toFixed(1)}" y2="${(yR7_2163 - 20).toFixed(1)}" class="rej-branch"/>`,
  )
  parts.push(
    crossMark(
      sx(8),
      yR7_2163 - 20,
      3.4,
      '#2163 R8 再试 done（9 通新录确认多挂对 0 通，停在 v1 锚点）',
    ),
  )
  parts.push(
    `<text x="${(sx(8) - 4).toFixed(1)}" y="${(yR7_2163 - 30).toFixed(1)}" text-anchor="end" class="val-muted">R8 再试done(+0)</text>`,
  )

  // (b) #2222 falsified attempts on 595-call pool + paired audio A/B
  const t595BySlot = new Map(TUNE595_SPINE.map(p => [p.slot, p]))
  for (const rej of [
    {
      slot: 10,
      from: 9,
      cost: T595.r02a.algorithm.cost,
      lbl: `R2a 并题 ${T595.r02a.algorithm.cost}`,
      dx: -8,
      dy: -9,
      anchor: 'middle',
      title: `#2222 R2a 五题并两题（595 通代价恶化至 ${T595.r02a.algorithm.cost}）`,
    },
    {
      slot: 12,
      from: 10,
      cost: T595.r04.algorithm.cost,
      lbl: `R4 单句硬放宽 ${T595.r04.algorithm.cost}（误 ${T595.r04.algorithm.early}）`,
      dx: 8,
      dy: 4,
      anchor: 'start',
      title: `#2222 R4 单句硬放宽 lets_go（595 通代价 ${T595.r04.algorithm.cost}，误挂涨至 ${T595.r04.algorithm.early}）`,
    },
    {
      slot: 16,
      from: 15,
      cost: T595.r08a.algorithm.cost,
      lbl: `R8a 全删守门 ${T595.r08a.algorithm.cost}`,
      dx: -9,
      dy: -8,
      anchor: 'end',
      title: `#2222 R8a 全删守门 1+1 粗筛（595 通代价 ${T595.r08a.algorithm.cost}，快通道误挂 ${T595.r08a.algorithm.early}）`,
    },
  ]) {
    const p0 = t595BySlot.get(rej.from)
    const rx = sx(rej.slot)
    const ry = sy(rej.cost)
    parts.push(
      `<line x1="${sx(p0.slot).toFixed(1)}" y1="${sy(p0.r.algorithm.cost).toFixed(1)}" x2="${rx.toFixed(1)}" y2="${ry.toFixed(1)}" class="rej-branch"/>`,
    )
    parts.push(crossMark(rx, ry, 3.6, rej.title))
    parts.push(
      `<text x="${(rx + rej.dx).toFixed(1)}" y="${(ry + rej.dy).toFixed(1)}" text-anchor="${rej.anchor}" class="val-muted">${esc(rej.lbl)}</text>`,
    )
  }

  // R3 & R5 60-call paired audio A/B falsifications above the 155 plateau
  const yV2_595 = sy(T595.v2.algorithm.cost)
  const r3c0 = R03.readings.parent.all.algorithm.cost
  const r3c1 = R03.readings.candidate.all.algorithm.cost
  const r5c0 = R05.readings.parent.all.algorithm.cost
  const r5c1 = R05.readings.candidate.all.algorithm.cost
  for (const [slot, lbl, title] of [
    [
      11,
      `R3 重录(${r3c0}→${r3c1})`,
      `#2222 R3 催模型道别（60 通同剧本重录配对代价 ${r3c0}→${r3c1}，误挂淘汰）`,
    ],
    [
      13,
      `R5 重录(${r5c0}→${r5c1})`,
      `#2222 R5 防子话题交代（60 通同剧本重录配对代价 ${r5c0}→${r5c1}，护栏淘汰）`,
    ],
  ]) {
    const cx = sx(slot)
    const cy = yV2_595 - 18
    parts.push(
      `<line x1="${cx.toFixed(1)}" y1="${(yV2_595 - 2).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" class="rej-branch"/>`,
    )
    parts.push(crossMark(cx, cy, 3.3, title))
    parts.push(
      `<text x="${cx.toFixed(1)}" y="${(cy - 9).toFixed(1)}" text-anchor="middle" class="val-muted">${esc(lbl)}</text>`,
    )
  }

  // Series 2 (Teal): 595-call 10-language expanded tuning pool (#2222 v1 -> v3)
  const poly595 = TUNE595_SPINE.map(
    p => `${sx(p.slot).toFixed(1)},${sy(p.r.algorithm.cost).toFixed(1)}`,
  ).join(' ')
  parts.push(`<polyline points="${poly595}" class="line-595"/>`)
  for (const p of TUNE595_SPINE) {
    const cx = sx(p.slot)
    const cy = sy(p.r.algorithm.cost)
    const title = `${p.name}：总代价 ${p.r.algorithm.cost}（误挂 ${p.r.algorithm.early}，漏挂 ${p.r.algorithm.missed}）`
    if (p.star) {
      parts.push(
        `<g><title>${esc(title)}</title><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6.8" class="star-595"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.6" class="star-inner"/></g>`,
      )
    } else {
      parts.push(
        `<rect x="${(cx - 4).toFixed(1)}" y="${(cy - 4).toFixed(1)}" width="8" height="8" rx="1.5" class="dot-595"><title>${esc(title)}</title></rect>`,
      )
    }
  }

  // Series 1 (Blue): 434-call continuous 16-round core (v0 -> v3)
  const poly434 = CORE434_SPINE.map(p => `${sx(p.slot).toFixed(1)},${sy(p.cost).toFixed(1)}`).join(
    ' ',
  )
  parts.push(`<polyline points="${poly434}" class="line-main"/>`)
  for (const p of CORE434_SPINE) {
    const cx = sx(p.slot)
    const cy = sy(p.cost)
    const title = `${p.name}（434 通同口径）：总代价 ${p.cost}（误挂 ${p.early}，漏挂 ${p.missed}）`
    if (p.star) {
      parts.push(
        `<g><title>${esc(title)}</title><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6.8" class="star-434"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.6" class="star-inner"/></g>`,
      )
    } else {
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.3" class="dot-main"><title>${esc(title)}</title></circle>`,
      )
    }
  }

  // Direct labels on 434-call continuous line
  const drop434 = (((H.start.all.cost - C434.v3.algorithm.cost) / H.start.all.cost) * 100).toFixed(
    1,
  )
  const coreBySlot = new Map(CORE434_SPINE.map(p => [p.slot, p]))
  for (const l of [
    { slot: 0, text: `v0 ${H.start.all.cost}`, dx: 0, dy: 16, anchor: 'start', cls: 'val-strong' },
    {
      slot: 1,
      text: `${H.r1.all.cost}（多轮误挂暴露）`,
      dx: 0,
      dy: -10,
      anchor: 'start',
      cls: 'val-ink',
    },
    { slot: 3, text: `${H.r3.all.cost}`, dx: 6, dy: -7, anchor: 'start', cls: 'val-ink' },
    {
      slot: 4,
      text: `收尾交换 ${H.r4.all.cost}`,
      dx: -4,
      dy: 16,
      anchor: 'middle',
      cls: 'val-strong',
    },
    {
      slot: 8,
      text: `v1 ${C434.anchor.algorithm.cost}`,
      dx: 0,
      dy: 17,
      anchor: 'middle',
      cls: 'val-strong',
    },
    {
      slot: 10,
      text: `v2 ${C434.v2.algorithm.cost}`,
      dx: 0,
      dy: 17,
      anchor: 'middle',
      cls: 'val-strong',
    },
    {
      slot: 14,
      text: `${C434.r06.algorithm.cost}`,
      dx: -4,
      dy: 15,
      anchor: 'middle',
      cls: 'val-ink',
    },
    {
      slot: 16,
      text: `434集 v3 ${C434.v3.algorithm.cost} (-${drop434}%)`,
      dx: 6,
      dy: 14,
      anchor: 'end',
      cls: 'val-strong',
    },
  ]) {
    const p = coreBySlot.get(l.slot)
    parts.push(
      `<text x="${(sx(p.slot) + l.dx).toFixed(1)}" y="${(sy(p.cost) + l.dy).toFixed(1)}" text-anchor="${l.anchor}" class="${l.cls}">${esc(l.text)}</text>`,
    )
  }

  // Direct labels on 595-call 10-language pool line
  const drop595 = (
    ((T595.anchor.algorithm.cost - T595.v3.algorithm.cost) / T595.anchor.algorithm.cost) *
    100
  ).toFixed(1)
  for (const l of [
    {
      slot: 8,
      text: `595池 ${T595.anchor.algorithm.cost}`,
      dx: 2,
      dy: -10,
      anchor: 'start',
      cls: 'val-ink',
    },
    {
      slot: 10,
      text: `${T595.v2.algorithm.cost}`,
      dx: 0,
      dy: -10,
      anchor: 'middle',
      cls: 'val-strong',
    },
    {
      slot: 14,
      text: `${T595.r06.algorithm.cost}`,
      dx: -4,
      dy: -9,
      anchor: 'middle',
      cls: 'val-ink',
    },
    {
      slot: 16,
      text: `595池 v3 ${T595.v3.algorithm.cost} (-${drop595}%)`,
      dx: 6,
      dy: -11,
      anchor: 'end',
      cls: 'val-strong',
    },
  ]) {
    const p = t595BySlot.get(l.slot)
    parts.push(
      `<text x="${(sx(p.slot) + l.dx).toFixed(1)}" y="${(sy(p.r.algorithm.cost) + l.dy).toFixed(1)}" text-anchor="${l.anchor}" class="${l.cls}">${esc(l.text)}</text>`,
    )
  }

  parts.push(`<line x1="${x0}" x2="${x1}" y1="${y1}" y2="${y1}" class="axis"/>`)
  for (const s of SLOTS) {
    const x = sx(s.x)
    parts.push(
      `<text x="${x.toFixed(1)}" y="${y1 + 16}" text-anchor="middle" class="x-lbl">${esc(s.label)}</text>`,
    )
    parts.push(
      `<text x="${x.toFixed(1)}" y="${y1 + 28}" text-anchor="middle" class="x-sub">${esc(s.sub)}</text>`,
    )
  }
  return parts.join('\n')
}

function buildLatencyPanel() {
  const x0 = 54
  const x1 = 460
  const y0 = 426
  const y1 = 540
  const minY = 2.0
  const maxY = 4.5
  const sx = slot => x0 + (slot / 16) * (x1 - x0)
  const sy = sec => y1 - ((sec - minY) / (maxY - minY)) * (y1 - y0)

  const parts = []
  parts.push(`<rect x="20" y="374" width="460" height="202" rx="8" class="card"/>`)
  parts.push(
    `<text x="36" y="396" class="p-title">2. 道别后挂断等待中位数 p50 全历史（秒，越短越利落）</text>`,
  )
  parts.push(
    `<text x="36" y="412" class="p-sub">2163·R6 合钟省 1.15s，2222·R1 标点分档再省 0.17s，静默期跑 decide 不增慢</text>`,
  )

  for (const tick of [2.5, 3.0, 3.5, 4.0]) {
    const y = sy(tick)
    parts.push(
      `<line x1="${x0}" x2="${x1}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="grid"/>`,
    )
    parts.push(
      `<text x="${x0 - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="tick">${tick.toFixed(1)}s</text>`,
    )
  }

  // R8 shortened-silence candidate (1440/1690 ms) caught by holdout replyCut guardrail
  const r8ShortSec = C434.r08.latency.deadAirMsP50 / 1000
  parts.push(
    `<line x1="${sx(15).toFixed(1)}" y1="${sy(C434.r07.latency.deadAirMsP50 / 1000).toFixed(1)}" x2="${sx(16).toFixed(1)}" y2="${(sy(r8ShortSec) + 12).toFixed(1)}" class="rej-branch"/>`,
  )
  parts.push(
    crossMark(
      sx(16),
      sy(r8ShortSec) + 12,
      3.2,
      'R8 1.44/1.69s 缩静默被留出集抓出尾音截断上升，消融撤回',
    ),
  )
  parts.push(
    `<text x="${(sx(16) - 9).toFixed(1)}" y="${(sy(r8ShortSec) + 16).toFixed(1)}" text-anchor="end" class="val-muted">1.44s缩钟拦下保尾音</text>`,
  )

  const poly = CORE434_SPINE.map(
    p => `${sx(p.slot).toFixed(1)},${sy(p.p50 / 1000).toFixed(1)}`,
  ).join(' ')
  parts.push(`<polyline points="${poly}" class="line-main"/>`)

  for (const p of CORE434_SPINE) {
    const cx = sx(p.slot)
    const cy = sy(p.p50 / 1000)
    const sec = (Math.round(p.p50 / 10) / 100).toFixed(2)
    if (p.star) {
      parts.push(
        `<g><title>${esc(`${p.name}：等待中位数 ${sec}s`)}</title><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" class="star-434"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.2" class="star-inner"/></g>`,
      )
    } else {
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.8" class="dot-main"><title>${esc(`${p.name}：等待中位数 ${sec}s`)}</title></circle>`,
      )
    }
  }

  const fmtS = ms => `${(Math.round(ms / 10) / 100).toFixed(2)}s`
  const coreBySlot = new Map(CORE434_SPINE.map(p => [p.slot, p]))
  for (const l of [
    {
      slot: 0,
      text: `v0 ${fmtS(H.start.all.p50)}`,
      dx: 4,
      dy: 14,
      anchor: 'start',
      cls: 'val-ink',
    },
    {
      slot: 1,
      text: `两段等待 ${fmtS(H.r1.all.p50)}`,
      dx: 0,
      dy: -9,
      anchor: 'start',
      cls: 'val-ink',
    },
    {
      slot: 6,
      text: `一口钟 ${fmtS(H.r6.all.p50)}`,
      dx: -6,
      dy: 15,
      anchor: 'middle',
      cls: 'val-strong',
    },
    {
      slot: 10,
      text: `v2 ${fmtS(C434.v2.latency.deadAirMsP50)}`,
      dx: 0,
      dy: -10,
      anchor: 'middle',
      cls: 'val-strong',
    },
    {
      slot: 16,
      text: `v3 ${fmtS(C434.v3.latency.deadAirMsP50)}`,
      dx: 4,
      dy: -10,
      anchor: 'end',
      cls: 'val-strong',
    },
  ]) {
    const p = coreBySlot.get(l.slot)
    parts.push(
      `<text x="${(sx(p.slot) + l.dx).toFixed(1)}" y="${(sy(p.p50 / 1000) + l.dy).toFixed(1)}" text-anchor="${l.anchor}" class="${l.cls}">${esc(l.text)}</text>`,
    )
  }

  parts.push(`<line x1="${x0}" x2="${x1}" y1="${y1}" y2="${y1}" class="axis"/>`)
  for (const [slot, txt] of [
    [0, 'v0'],
    [2, '2163·R2'],
    [4, 'R4'],
    [6, 'R6'],
    [8, 'v1★'],
    [10, 'v2★'],
    [13, '2222·R5'],
    [16, 'v3★'],
  ]) {
    parts.push(
      `<text x="${sx(slot).toFixed(1)}" y="${y1 + 17}" text-anchor="middle" class="x-lbl">${txt}</text>`,
    )
  }
  return parts.join('\n')
}

function buildTokenPanel() {
  const x0 = 536
  const x1 = 938
  const y0 = 426
  const y1 = 540
  const minY = 24
  const maxY = 74
  // Slots 8..16 mapped across Panel 3 (#2222 rounds where exact per-call decision input tokens are measured)
  const sx = slot => x0 + ((slot - 8) / 8) * (x1 - x0)
  const sy = valK => y1 - ((valK - minY) / (maxY - minY)) * (y1 - y0)
  const tokK = r => r.resources.decisionInputTokensPerCallPreHang / 1000

  const parts = []
  parts.push(`<rect x="500" y="374" width="460" height="202" rx="8" class="card"/>`)
  parts.push(
    `<text x="516" y="396" class="p-title">3. 每通挂断前判定输入 token（千 token，595 通池，越少越省）</text>`,
  )
  parts.push(
    `<text x="516" y="412" class="p-sub">v2 加 done 推高流式开销；v3 从流里删去 quote 与 keep（移交 decide）后反低于 v1</text>`,
  )

  for (const tick of [30, 45, 60, 70]) {
    const y = sy(tick)
    parts.push(
      `<line x1="${x0}" x2="${x1}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="grid"/>`,
    )
    parts.push(
      `<text x="${x0 - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="tick">${tick}k</text>`,
    )
  }

  const ay = sy(tokK(T595.anchor))
  parts.push(
    `<line x1="${x0}" x2="${x1}" y1="${ay.toFixed(1)}" y2="${ay.toFixed(1)}" class="ref-line"/>`,
  )

  const bySlot = new Map(TUNE595_SPINE.map(p => [p.slot, p]))
  for (const rej of [
    {
      slot: 10,
      from: 9,
      r: T595.r02a,
      lbl: `R2a ${tokK(T595.r02a).toFixed(1)}k`,
      dx: -4,
      dy: -8,
      anchor: 'middle',
    },
    {
      slot: 12,
      from: 10,
      r: T595.r04,
      lbl: `R4 ${tokK(T595.r04).toFixed(1)}k`,
      dx: 0,
      dy: -8,
      anchor: 'middle',
    },
    {
      slot: 16,
      from: 15,
      r: T595.r08a,
      lbl: `R8a ${tokK(T595.r08a).toFixed(1)}k（误挂失守）`,
      dx: -9,
      dy: 4,
      anchor: 'end',
    },
  ]) {
    const p0 = bySlot.get(rej.from)
    const rx = sx(rej.slot)
    const ry = sy(tokK(rej.r))
    parts.push(
      `<line x1="${sx(p0.slot).toFixed(1)}" y1="${sy(tokK(p0.r)).toFixed(1)}" x2="${rx.toFixed(1)}" y2="${ry.toFixed(1)}" class="rej-branch"/>`,
    )
    parts.push(crossMark(rx, ry, 3.4, `${rej.lbl}`))
    parts.push(
      `<text x="${(rx + rej.dx).toFixed(1)}" y="${(ry + rej.dy).toFixed(1)}" text-anchor="${rej.anchor}" class="val-muted">${esc(rej.lbl)}</text>`,
    )
  }

  const tSpineWithR8 = [
    ...TUNE595_SPINE.slice(0, 5),
    { slot: 15.55, key: 'r08', r: T595.r08, star: false, name: '#2222 R8 流式减题' },
    TUNE595_SPINE[5],
  ]
  const poly = tSpineWithR8
    .map(p => `${sx(p.slot).toFixed(1)},${sy(tokK(p.r)).toFixed(1)}`)
    .join(' ')
  parts.push(`<polyline points="${poly}" class="line-595"/>`)

  for (const p of tSpineWithR8) {
    const cx = sx(p.slot)
    const cy = sy(tokK(p.r))
    if (p.star) {
      parts.push(
        `<g><title>${esc(`${p.name}：${p.r.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US')} tok/通`)}</title><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" class="star-595"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.2" class="star-inner"/></g>`,
      )
    } else {
      parts.push(
        `<rect x="${(cx - 3.6).toFixed(1)}" y="${(cy - 3.6).toFixed(1)}" width="7.2" height="7.2" rx="1.4" class="dot-595"/>`,
      )
    }
  }

  const savePct = (
    ((T595.v2.resources.decisionInputTokensPerCallPreHang -
      T595.v3.resources.decisionInputTokensPerCallPreHang) /
      T595.v2.resources.decisionInputTokensPerCallPreHang) *
    100
  ).toFixed(1)
  for (const l of [
    {
      slot: 8,
      text: `v1 ${tokK(T595.anchor).toFixed(1)}k`,
      dx: 4,
      dy: -9,
      anchor: 'start',
      cls: 'val-ink',
    },
    {
      slot: 10,
      text: `v2 ${tokK(T595.v2).toFixed(1)}k`,
      dx: 4,
      dy: 16,
      anchor: 'middle',
      cls: 'val-strong',
    },
    {
      slot: 14,
      text: `${tokK(T595.r06).toFixed(1)}k`,
      dx: -4,
      dy: -8,
      anchor: 'middle',
      cls: 'val-ink',
    },
    {
      slot: 15,
      text: `${tokK(T595.r07).toFixed(1)}k`,
      dx: 7,
      dy: -6,
      anchor: 'start',
      cls: 'val-ink',
    },
    {
      slot: 16,
      text: `v3 ${tokK(T595.v3).toFixed(1)}k (-${savePct}%)`,
      dx: 4,
      dy: 17,
      anchor: 'end',
      cls: 'val-strong',
    },
  ]) {
    const p = bySlot.get(l.slot)
    parts.push(
      `<text x="${(sx(p.slot) + l.dx).toFixed(1)}" y="${(sy(tokK(p.r)) + l.dy).toFixed(1)}" text-anchor="${l.anchor}" class="${l.cls}">${esc(l.text)}</text>`,
    )
  }

  parts.push(`<line x1="${x0}" x2="${x1}" y1="${y1}" y2="${y1}" class="axis"/>`)
  for (const [slot, txt] of [
    [8, 'v1★'],
    [9, 'R1'],
    [10, 'v2★'],
    [11, 'R3'],
    [12, 'R4'],
    [13, 'R5'],
    [14, 'R6'],
    [15, 'R7'],
    [16, 'v3★'],
  ]) {
    parts.push(
      `<text x="${sx(slot).toFixed(1)}" y="${y1 + 17}" text-anchor="middle" class="x-lbl">${txt}</text>`,
    )
  }
  return parts.join('\n')
}

function buildBottomCards() {
  const parts = []

  // Card 4: Four-generation Precision & Recall leap on 434-call common core
  parts.push(`<rect x="20" y="590" width="302" height="168" rx="8" class="card"/>`)
  parts.push(
    `<text x="36" y="612" class="p-title">4. 四代定稿召回率跃迁（434 通贯穿核心集）</text>`,
  )
  parts.push(
    `<text x="36" y="628" class="p-sub">召回率从 48.6% 升至 85.1%，误挂仅余 2 通语音听错</text>`,
  )

  const genRows = [
    {
      name: '起点 v0',
      rec: Number((100 * H.start.all.recall).toFixed(1)),
      prec: Number((100 * H.start.all.precision).toFixed(1)),
      early: H.start.all.early,
      cls: 'bar-muted',
      bold: false,
    },
    {
      name: '锚点 v1',
      rec: C434.anchor.algorithm.recall,
      prec: C434.anchor.algorithm.precision,
      early: C434.anchor.algorithm.early,
      cls: 'bar-main',
      bold: false,
    },
    {
      name: '首程 v2',
      rec: C434.v2.algorithm.recall,
      prec: C434.v2.algorithm.precision,
      early: C434.v2.algorithm.early,
      cls: 'bar-main',
      bold: false,
    },
    {
      name: '定稿 v3',
      rec: C434.v3.algorithm.recall,
      prec: C434.v3.algorithm.precision,
      early: C434.v3.algorithm.early,
      cls: 'bar-good',
      bold: true,
    },
  ]
  genRows.forEach((r, i) => {
    const y = 642 + i * 24
    const w = (r.rec / 100) * 116
    parts.push(
      `<text x="82" y="${y + 12}" text-anchor="end" class="${r.bold ? 'val-strong' : 'tick'}">${esc(r.name)}</text>`,
    )
    parts.push(
      `<rect x="90" y="${y}" width="${w.toFixed(1)}" height="14" rx="3" class="${r.cls}"/>`,
    )
    parts.push(
      `<text x="${(96 + w).toFixed(1)}" y="${y + 11}" class="${r.bold ? 'val-strong' : 'val-ink'}">召回 ${r.rec.toFixed(1)}% · 误 ${r.early}</text>`,
    )
  })
  parts.push(
    `<text x="36" y="747" class="foot">定稿 v3 精确率 ${C434.v3.algorithm.precision}%（多轮对抗人为误挂全部清零）</text>`,
  )

  // Card 5: One-shot OOD Fresh Set m10fresh2 (60 calls)
  parts.push(`<rect x="339" y="590" width="302" height="168" rx="8" class="card"/>`)
  parts.push(
    `<text x="355" y="612" class="p-title">5. 只测 1 次新场景终验（m10fresh2，60 通）</text>`,
  )
  parts.push(
    `<text x="355" y="628" class="p-sub">60 个全新领域，1–4 轮对话；真人 40 通定稿 0 错</text>`,
  )

  const freshRows = [
    {
      name: '锚点 v1',
      cost: freshAnchor.algorithm.cost,
      tokK: freshAnchor.resources.decisionInputTokensPerCallPreHang / 1000,
      cls: 'bar-muted',
      bold: false,
    },
    {
      name: '首程 v2',
      cost: freshV2.algorithm.cost,
      tokK: freshV2.resources.decisionInputTokensPerCallPreHang / 1000,
      cls: 'bar-main',
      bold: false,
    },
    {
      name: '定稿 v3',
      cost: freshV3.algorithm.cost,
      tokK: freshV3.resources.decisionInputTokensPerCallPreHang / 1000,
      cls: 'bar-good',
      bold: true,
    },
  ]
  freshRows.forEach((r, i) => {
    const y = 646 + i * 30
    const cw = (r.cost / 6) * 78
    const tw = (r.tokK / 145) * 92
    parts.push(
      `<text x="403" y="${y + 12}" text-anchor="end" class="${r.bold ? 'val-strong' : 'tick'}">${esc(r.name)}</text>`,
    )
    parts.push(
      `<rect x="411" y="${y}" width="${cw.toFixed(1)}" height="15" rx="3" class="${r.cls}"/>`,
    )
    parts.push(
      `<text x="${(416 + cw).toFixed(1)}" y="${y + 12}" class="${r.bold ? 'val-strong' : 'val-ink'}">代价 ${r.cost}</text>`,
    )
    parts.push(
      `<rect x="528" y="${y}" width="${tw.toFixed(1)}" height="15" rx="3" class="${r.cls}"/>`,
    )
    parts.push(
      `<text x="${(528 + tw - 5).toFixed(1)}" y="${y + 12}" text-anchor="end" class="bar-in-lbl">${r.tokK.toFixed(1)}k</text>`,
    )
  })
  parts.push(
    `<text x="355" y="747" class="foot">左列总代价（5 → 3，-40%），右列每通 token（-19.5%）</text>`,
  )

  // Card 6: 5-Model Panel L3 Hard Calls (715 primary calls)
  parts.push(`<rect x="658" y="590" width="302" height="168" rx="8" class="card"/>`)
  parts.push(`<text x="674" y="612" class="p-title">6. 五模型测验组 L3 难题攻克（715 通）</text>`)
  parts.push(
    `<text x="674" y="628" class="p-sub">错误率 ≥ 2/3 的难题，随策略变强累计减少 40.0%</text>`,
  )

  const m10fresh2Diff0L3 = Object.entries(DIFF0.calls).filter(
    ([id, c]) => id.startsWith('m10fresh2:') && c.level === 'L3',
  ).length
  const v2L3All715 = DIFF1.summary.L3 + m10fresh2Diff0L3
  const l3DropPct = (((DIFF0.summary.L3 - DIFF2.summary.L3) / DIFF0.summary.L3) * 100).toFixed(1)
  const l3Rows = [
    {
      name: '锚点 v1',
      count: DIFF0.summary.L3,
      note: `${DIFF0.summary.L3} 通`,
      cls: 'bar-muted',
      bold: false,
    },
    { name: '首程 v2', count: v2L3All715, note: `${v2L3All715} 通`, cls: 'bar-main', bold: false },
    {
      name: '定稿 v3',
      count: DIFF2.summary.L3,
      note: `${DIFF2.summary.L3} 通 (-${l3DropPct}%)`,
      cls: 'bar-good',
      bold: true,
    },
  ]
  l3Rows.forEach((r, i) => {
    const y = 646 + i * 30
    const w = (r.count / 72) * 132
    parts.push(
      `<text x="722" y="${y + 12}" text-anchor="end" class="${r.bold ? 'val-strong' : 'tick'}">${esc(r.name)}</text>`,
    )
    parts.push(
      `<rect x="730" y="${y}" width="${w.toFixed(1)}" height="15" rx="3" class="${r.cls}"/>`,
    )
    parts.push(
      `<text x="${(736 + w).toFixed(1)}" y="${y + 12}" class="${r.bold ? 'val-strong' : 'val-ink'}">${esc(r.note)}</text>`,
    )
  })
  parts.push(
    `<text x="674" y="747" class="foot">五模型全错题 ${DIFF0.summary.allWrongCount} → ${DIFF2.summary.allWrongCount} 通（m10fresh2 上 0 全错）</text>`,
  )

  return parts.join('\n')
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 772" width="100%" role="img" aria-label="live-hangup 十六轮全历史爬山轨迹与新场景终验指标图">
  <title>live-hangup 十六轮全历史爬山指标趋势图</title>
  <style>
    svg {
      --bg: #f7f6f2;
      --surface: #ffffff;
      --ink: #16181b;
      --ink-2: #3d444b;
      --ink-3: #687079;
      --grid: #e6e8eb;
      --axis: #cfd3d8;
      --s-main: #2a78d6;
      --s-rej: #eb6834;
      --s-good: #1baf7a;
      --band-2: #f2f8f5;
      --band-3: #eef5fd;
      --pill-1: #f1f3f5;
      --pill-2: #e3f5ec;
      --pill-3: #e3effc;
      --bar-muted: #94a3b8;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif;
      font-variant-numeric: tabular-nums;
    }
    @media (prefers-color-scheme: dark) {
      svg {
        --bg: #141619;
        --surface: #1c2024;
        --ink: #eef0f3;
        --ink-2: #bac1c8;
        --ink-3: #8c959f;
        --grid: #2a3036;
        --axis: #3d454d;
        --s-main: #3987e5;
        --s-rej: #d95926;
        --s-good: #199e70;
        --band-2: #162621;
        --band-3: #182332;
        --pill-1: #252b31;
        --pill-2: #193329;
        --pill-3: #1e3148;
        --bar-muted: #5a6572;
      }
    }
    .canvas { fill: var(--bg); }
    .card { fill: var(--surface); stroke: var(--axis); stroke-width: 1; }
    .h-title { font-size: 16px; font-weight: 700; fill: var(--ink); }
    .h-sub { font-size: 11.5px; fill: var(--ink-2); }
    .leg-txt { font-size: 11.5px; fill: var(--ink-2); }
    .p-title { font-size: 13.5px; font-weight: 700; fill: var(--ink); }
    .p-sub { font-size: 11px; fill: var(--ink-3); }
    .phase1-pill { fill: var(--pill-1); }
    .phase2-pill { fill: var(--pill-2); }
    .phase3-pill { fill: var(--pill-3); }
    .phase2-band { fill: var(--band-2); }
    .phase3-band { fill: var(--band-3); }
    .phase-lbl { font-size: 10px; fill: var(--ink-3); }
    .phase-lbl-2 { font-size: 10px; font-weight: 600; fill: var(--ink-2); }
    .grid { stroke: var(--grid); stroke-width: 1; }
    .ref-line { stroke: var(--axis); stroke-width: 1; stroke-dasharray: 4 3; }
    .axis { stroke: var(--axis); stroke-width: 1.2; }
    .tick { font-size: 11px; fill: var(--ink-3); }
    .x-lbl { font-size: 10px; font-weight: 600; fill: var(--ink-2); }
    .x-sub { font-size: 9px; fill: var(--ink-3); }
    .line-main { fill: none; stroke: var(--s-main); stroke-width: 2.4; stroke-linejoin: round; stroke-linecap: round; }
    .line-595 { fill: none; stroke: var(--s-good); stroke-width: 2.2; stroke-linejoin: round; stroke-linecap: round; }
    .dot-main { fill: var(--s-main); stroke: var(--surface); stroke-width: 1.8; }
    .dot-595 { fill: var(--s-good); stroke: var(--surface); stroke-width: 1.8; }
    .star-434 { fill: var(--s-main); stroke: var(--surface); stroke-width: 2; }
    .star-595 { fill: var(--s-good); stroke: var(--surface); stroke-width: 2; }
    .star-inner { fill: var(--surface); }
    .rej-branch { stroke: var(--s-rej); stroke-width: 1.3; stroke-dasharray: 3 3; opacity: 0.85; }
    .rej-ring { fill: var(--surface); stroke: var(--s-rej); stroke-width: 1.5; }
    .rej-x { stroke: var(--s-rej); stroke-width: 1.8; stroke-linecap: round; }
    .val-ink { font-size: 10.5px; font-weight: 600; fill: var(--ink-2); }
    .val-strong { font-size: 11px; font-weight: 700; fill: var(--ink); }
    .val-muted { font-size: 9.8px; fill: var(--ink-3); }
    .bar-muted { fill: var(--bar-muted); }
    .bar-main { fill: var(--s-main); }
    .bar-good { fill: var(--s-good); }
    .bar-in-lbl { font-size: 10.5px; font-weight: 600; fill: #ffffff; }
    .foot { font-size: 10.5px; fill: var(--ink-3); }
  </style>

  <rect x="0" y="0" width="980" height="772" rx="10" class="canvas"/>

  <text x="24" y="26" class="h-title">live-hangup 十六轮全历史爬山全貌：核心集错误代价累计降 65.2%，十语种池降 40.7% 且省 token</text>
  <text x="24" y="45" class="h-sub">跨三代架构（卡 #2154/#2163 八轮 → #2222 首程三轮 → #2222 第二程五轮），全库 835 通真实通话实测；数字均由 bench/build-trend-svg.mjs 生成</text>

  <g transform="translate(24, 67)">
    <circle cx="5" cy="-4" r="4.5" class="dot-main"/>
    <text x="15" y="0" class="leg-txt">434 通贯穿全史核心集（v0 → v3，207 → 72）</text>
    <rect x="284" y="-8" width="8" height="8" rx="1.5" class="dot-595"/>
    <text x="298" y="0" class="leg-txt">595 通十语种扩充调优池（v1 → v3，177 → 105）</text>
    <circle cx="590" cy="-4" r="6" class="star-595"/>
    <circle cx="590" cy="-4" r="3" class="star-inner"/>
    <text x="601" y="0" class="leg-txt">三代定稿（v1 / v2 / v3 ★）</text>
    <circle cx="764" cy="-4" r="6" class="rej-ring"/>
    <path d="M 760.5 -7.5 L 767.5 -0.5 M 760.5 -0.5 L 767.5 -7.5" class="rej-x"/>
    <text x="775" y="0" class="leg-txt">实测否证的支线（共 7 次）</text>
  </g>

  ${buildHeroCostPanel()}
  ${buildLatencyPanel()}
  ${buildTokenPanel()}
  ${buildBottomCards()}
</svg>
`

const outPath = process.argv[2]
  ? new URL(process.argv[2], `file://${process.cwd()}/`)
  : here('../rounds/trend.svg')
writeFileSync(outPath, svg)
console.log(`Wrote ${outPath.pathname} (${svg.length} bytes)`)
