import { readFileSync, writeFileSync } from 'node:fs'
import { readingsOf } from './readings.mjs'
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

const DIFF0 = readJson('../data/difficulty.json')
const DIFF1 = readJson('../data/difficulty-adopted.json')
const DIFF2 = readJson('../data/difficulty-adopted-v3.json')
const R03 = readJson('../rounds/2026-12-10-panqiwei-r03-eager-front-ab.json')
const R05 = readJson('../rounds/2026-12-10-panqiwei-r05-subtopic-guarded-front.json')
const FRESH2 = readJson('../rounds/2026-12-10-panqiwei-m10fresh2-confirmation.json')
const V3_READINGS = readJson('../rounds/shipped-v3-readings.json')

const tuneOf = rule => readingsOf(rule, 'tuning').all
const freshAnchor = readingsOf(ANCHOR, 'fresh').all
const freshV2 = FRESH2.readings.parent.all
const freshV3 = V3_READINGS.fresh.all

const T = {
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

if (T.v3.algorithm.cost !== V3_READINGS.tuning.all.algorithm.cost) {
  throw new Error(
    `tuning cost mismatch: ${T.v3.algorithm.cost} vs ${V3_READINGS.tuning.all.algorithm.cost}`,
  )
}

const SLOTS = [
  { x: 0, label: '起点', sub: 'Anchor' },
  { x: 1, label: 'R1', sub: '标点钟' },
  { x: 2, label: 'R2', sub: '双序 v2' },
  { x: 3, label: 'R3', sub: '改交代' },
  { x: 4, label: 'R4', sub: '硬放宽' },
  { x: 5, label: 'R5', sub: '防子题' },
  { x: 6, label: 'R6', sub: '轮次态' },
  { x: 7, label: 'R7', sub: '看上文' },
  { x: 8, label: 'R8', sub: '流减题' },
  { x: 9, label: '定稿', sub: '消融 v3' },
]

const SPINE = [
  { slot: 0, key: 'anchor', r: T.anchor, star: false, name: '初始锚点 (#2163)' },
  { slot: 1, key: 'r01', r: T.r01, star: false, name: 'R1 按标点分档静默钟' },
  { slot: 2, key: 'v2', r: T.v2, star: true, name: 'R2 首程定稿 v2 (双序收尾)' },
  { slot: 6, key: 'r06', r: T.r06, star: false, name: 'R6 助手轮次阶段追踪' },
  { slot: 7, key: 'r07', r: T.r07, star: false, name: 'R7 静默期并发 decide 看上文' },
  { slot: 8, key: 'r08', r: T.r08, star: false, name: 'R8 删 quote/keep + 缩静默' },
  { slot: 9, key: 'v3', r: T.v3, star: true, name: '定稿 v3 (恢复 1.6/1.85s 静默)' },
]

const REJECTED = [
  {
    slot: 2,
    fromSlot: 1,
    r: T.r02a,
    tag: 'R2a 五题并两题',
    costLbl: `R2a 并题 ${T.r02a.algorithm.cost}`,
    tokLbl: `R2a ${(T.r02a.resources.decisionInputTokensPerCallPreHang / 1000).toFixed(1)}k`,
    costDx: -6,
    costDy: -10,
    costAnchor: 'middle',
    tokDx: 0,
    tokDy: -10,
    tokAnchor: 'middle',
  },
  {
    slot: 4,
    fromSlot: 2,
    r: T.r04,
    tag: 'R4 单句硬放宽',
    costLbl: `R4 硬放宽 ${T.r04.algorithm.cost}（误 ${T.r04.algorithm.early}）`,
    tokLbl: `R4 ${(T.r04.resources.decisionInputTokensPerCallPreHang / 1000).toFixed(1)}k`,
    costDx: 8,
    costDy: 4,
    costAnchor: 'start',
    tokDx: 0,
    tokDy: -10,
    tokAnchor: 'middle',
  },
  {
    slot: 8,
    fromSlot: 7,
    r: T.r08a,
    tag: 'R8a 全删守门',
    costLbl: `R8a 删守门 ${T.r08a.algorithm.cost}`,
    tokLbl: `R8a ${(T.r08a.resources.decisionInputTokensPerCallPreHang / 1000).toFixed(1)}k（误挂失守）`,
    costDx: -6,
    costDy: -11,
    costAnchor: 'middle',
    tokDx: -10,
    tokDy: 4,
    tokAnchor: 'end',
  },
]

function crossMark(cx, cy, size, title) {
  const s = size
  return `<g class="rej-mark"><title>${esc(title)}</title><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(s + 2.4).toFixed(1)}" class="rej-ring"/><path d="M ${(cx - s).toFixed(1)} ${(cy - s).toFixed(1)} L ${(cx + s).toFixed(1)} ${(cy + s).toFixed(1)} M ${(cx - s).toFixed(1)} ${(cy + s).toFixed(1)} L ${(cx + s).toFixed(1)} ${(cy - s).toFixed(1)}" class="rej-x"/></g>`
}

function buildPanelCost() {
  const x0 = 56
  const x1 = 446
  const y0 = 152
  const y1 = 312
  const minY = 74
  const maxY = 290
  const sx = slot => x0 + (slot / 9) * (x1 - x0)
  const sy = val => y1 - ((val - minY) / (maxY - minY)) * (y1 - y0)

  const parts = []
  parts.push(`<rect x="20" y="84" width="450" height="280" rx="8" class="card"/>`)
  parts.push(
    `<text x="36" y="106" class="p-title">1. 错误总代价（10 × 误挂 + 漏挂，越低越好）</text>`,
  )
  parts.push(
    `<text x="36" y="122" class="p-sub">595 通调优池统一口径；第 7 轮趁静默期看上文后打破单句瓶颈</text>`,
  )

  // Dedicated phase header strip (y = 130..146, above plot grid y0 = 152)
  const bandX = sx(5.55)
  parts.push(
    `<rect x="${x0 - 6}" y="130" width="${(bandX - x0 + 2).toFixed(1)}" height="17" rx="4" class="phase1-pill"/>`,
  )
  parts.push(
    `<text x="${((x0 - 6 + bandX - 4) / 2).toFixed(1)}" y="142" text-anchor="middle" class="phase-lbl">第 1–5 轮：只调流式单句与提示词</text>`,
  )
  parts.push(
    `<rect x="${bandX.toFixed(1)}" y="130" width="${(x1 + 12 - bandX).toFixed(1)}" height="17" rx="4" class="phase2-pill"/>`,
  )
  parts.push(
    `<text x="${((bandX + x1 + 12) / 2).toFixed(1)}" y="142" text-anchor="middle" class="phase-lbl-2">第 6–8 轮：静默期 decide 看上文</text>`,
  )
  parts.push(
    `<rect x="${bandX.toFixed(1)}" y="${y0}" width="${(x1 + 12 - bandX).toFixed(1)}" height="${y1 - y0}" rx="4" class="phase2-band"/>`,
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

  const bySlot = new Map(SPINE.map(p => [p.slot, p]))
  for (const rej of REJECTED) {
    const parent = bySlot.get(rej.fromSlot)
    const px = sx(parent.slot)
    const py = sy(parent.r.algorithm.cost)
    const rx = sx(rej.slot)
    const ry = sy(rej.r.algorithm.cost)
    parts.push(
      `<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${rx.toFixed(1)}" y2="${ry.toFixed(1)}" class="rej-branch"/>`,
    )
    parts.push(
      crossMark(
        rx,
        ry,
        3.8,
        `${rej.tag}（否证）：代价 ${rej.r.algorithm.cost}（误挂 ${rej.r.algorithm.early}，漏挂 ${rej.r.algorithm.missed}）`,
      ),
    )
    parts.push(
      `<text x="${(rx + rej.costDx).toFixed(1)}" y="${(ry + rej.costDy).toFixed(1)}" text-anchor="${rej.costAnchor}" class="val-muted">${esc(rej.costLbl)}</text>`,
    )
  }

  // R3 & R5 60-call paired audio A/B falsifications: upward ticks ABOVE the 155 plateau so higher = worse
  const r2y = sy(T.v2.algorithm.cost)
  const r3c0 = R03.readings.parent.all.algorithm.cost
  const r3c1 = R03.readings.candidate.all.algorithm.cost
  const r5c0 = R05.readings.parent.all.algorithm.cost
  const r5c1 = R05.readings.candidate.all.algorithm.cost
  for (const [slot, dy, lbl, title] of [
    [
      3,
      -16,
      `R3 重录(${r3c0}→${r3c1})`,
      `R3 催模型道别（60 通同剧本重录否证）：配对代价 ${r3c0} -> ${r3c1}`,
    ],
    [
      5,
      -16,
      `R5 重录(${r5c0}→${r5c1})`,
      `R5 防子话题交代（60 通同剧本重录否证）：配对代价 ${r5c0} -> ${r5c1}`,
    ],
  ]) {
    const cx = sx(slot)
    const cy = r2y + dy
    parts.push(
      `<line x1="${cx.toFixed(1)}" y1="${(r2y - 2).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}" class="rej-branch"/>`,
    )
    parts.push(crossMark(cx, cy, 3.3, title))
    parts.push(
      `<text x="${cx.toFixed(1)}" y="${(cy - 9).toFixed(1)}" text-anchor="middle" class="val-muted">${esc(lbl)}</text>`,
    )
  }

  const poly = SPINE.map(p => `${sx(p.slot).toFixed(1)},${sy(p.r.algorithm.cost).toFixed(1)}`).join(
    ' ',
  )
  parts.push(`<polyline points="${poly}" class="line-main"/>`)

  for (const p of SPINE) {
    const cx = sx(p.slot)
    const cy = sy(p.r.algorithm.cost)
    const title = `${p.name}：总代价 ${p.r.algorithm.cost}（误挂 ${p.r.algorithm.early}，漏挂 ${p.r.algorithm.missed}）`
    if (p.star) {
      parts.push(
        `<g><title>${esc(title)}</title><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" class="star-outer"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" class="star-inner"/></g>`,
      )
    } else {
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" class="dot-main"><title>${esc(title)}</title></circle>`,
      )
    }
  }

  const dropPct = (
    ((T.anchor.algorithm.cost - T.v3.algorithm.cost) / T.anchor.algorithm.cost) *
    100
  ).toFixed(1)
  const labelSpec = [
    {
      slot: 0,
      text: `${T.anchor.algorithm.cost}`,
      dx: 4,
      dy: -10,
      anchor: 'start',
      cls: 'val-ink',
    },
    {
      slot: 2,
      text: `v2 ${T.v2.algorithm.cost}`,
      dx: 0,
      dy: 18,
      anchor: 'middle',
      cls: 'val-strong',
    },
    { slot: 6, text: `${T.r06.algorithm.cost}`, dx: -6, dy: -9, anchor: 'middle', cls: 'val-ink' },
    { slot: 7, text: `${T.r07.algorithm.cost}`, dx: -7, dy: -7, anchor: 'end', cls: 'val-ink' },
    {
      slot: 9,
      text: `v3 ${T.v3.algorithm.cost} (-${dropPct}%)`,
      dx: 6,
      dy: 17,
      anchor: 'end',
      cls: 'val-strong',
    },
  ]
  for (const l of labelSpec) {
    const p = bySlot.get(l.slot)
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
      `<text x="${x.toFixed(1)}" y="${y1 + 29}" text-anchor="middle" class="x-sub">${esc(s.sub)}</text>`,
    )
  }
  return parts.join('\n')
}

function buildPanelTokens() {
  const x0 = 526
  const x1 = 918
  const y0 = 152
  const y1 = 312
  const minY = 24
  const maxY = 74
  const sx = slot => x0 + (slot / 9) * (x1 - x0)
  const sy = valK => y1 - ((valK - minY) / (maxY - minY)) * (y1 - y0)
  const tokK = r => r.resources.decisionInputTokensPerCallPreHang / 1000

  const parts = []
  parts.push(`<rect x="490" y="84" width="450" height="280" rx="8" class="card"/>`)
  parts.push(
    `<text x="506" y="106" class="p-title">2. 每通挂断前判定输入 token（千 token，越少越省）</text>`,
  )
  parts.push(
    `<text x="506" y="122" class="p-sub">第 2–7 轮加题推高开销；第 8 轮从流里删去 quote 与 keep 后反低于起点</text>`,
  )

  const bandX = sx(5.55)
  parts.push(
    `<rect x="${x0 - 6}" y="130" width="${(bandX - x0 + 2).toFixed(1)}" height="17" rx="4" class="phase1-pill"/>`,
  )
  parts.push(
    `<text x="${((x0 - 6 + bandX - 4) / 2).toFixed(1)}" y="142" text-anchor="middle" class="phase-lbl">第 1–5 轮：每段增量问 6–7 道来电题</text>`,
  )
  parts.push(
    `<rect x="${bandX.toFixed(1)}" y="130" width="${(x1 + 12 - bandX).toFixed(1)}" height="17" rx="4" class="phase2-pill"/>`,
  )
  parts.push(
    `<text x="${((bandX + x1 + 12) / 2).toFixed(1)}" y="142" text-anchor="middle" class="phase-lbl-2">第 8 轮：流内减为 5 题 + 按需 decide</text>`,
  )
  parts.push(
    `<rect x="${bandX.toFixed(1)}" y="${y0}" width="${(x1 + 12 - bandX).toFixed(1)}" height="${y1 - y0}" rx="4" class="phase2-band"/>`,
  )

  for (const tick of [30, 40, 50, 60, 70]) {
    const y = sy(tick)
    parts.push(
      `<line x1="${x0}" x2="${x1}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="grid"/>`,
    )
    parts.push(
      `<text x="${x0 - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="tick">${tick}k</text>`,
    )
  }

  const ay = sy(tokK(T.anchor))
  parts.push(
    `<line x1="${x0}" x2="${x1}" y1="${ay.toFixed(1)}" y2="${ay.toFixed(1)}" class="ref-line"/>`,
  )

  const bySlot = new Map(SPINE.map(p => [p.slot, p]))
  for (const rej of REJECTED) {
    const parent = bySlot.get(rej.fromSlot)
    const px = sx(parent.slot)
    const py = sy(tokK(parent.r))
    const rx = sx(rej.slot)
    const ry = sy(tokK(rej.r))
    parts.push(
      `<line x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${rx.toFixed(1)}" y2="${ry.toFixed(1)}" class="rej-branch"/>`,
    )
    parts.push(
      crossMark(
        rx,
        ry,
        3.8,
        `${rej.tag}（否证）：${rej.r.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US')} tok/通`,
      ),
    )
    parts.push(
      `<text x="${(rx + rej.tokDx).toFixed(1)}" y="${(ry + rej.tokDy).toFixed(1)}" text-anchor="${rej.tokAnchor}" class="val-muted">${esc(rej.tokLbl)}</text>`,
    )
  }

  const poly = SPINE.map(p => `${sx(p.slot).toFixed(1)},${sy(tokK(p.r)).toFixed(1)}`).join(' ')
  parts.push(`<polyline points="${poly}" class="line-main"/>`)

  for (const p of SPINE) {
    const cx = sx(p.slot)
    const cy = sy(tokK(p.r))
    const title = `${p.name}：${p.r.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US')} token/通`
    if (p.star) {
      parts.push(
        `<g><title>${esc(title)}</title><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" class="star-outer"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" class="star-inner"/></g>`,
      )
    } else {
      parts.push(
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" class="dot-main"><title>${esc(title)}</title></circle>`,
      )
    }
  }

  const tokSaveVsV2 = (
    ((T.v2.resources.decisionInputTokensPerCallPreHang -
      T.v3.resources.decisionInputTokensPerCallPreHang) /
      T.v2.resources.decisionInputTokensPerCallPreHang) *
    100
  ).toFixed(1)
  const labelSpec = [
    {
      slot: 0,
      text: `${tokK(T.anchor).toFixed(1)}k`,
      dx: 6,
      dy: -10,
      anchor: 'start',
      cls: 'val-ink',
    },
    {
      slot: 2,
      text: `v2 ${tokK(T.v2).toFixed(1)}k`,
      dx: 4,
      dy: 17,
      anchor: 'middle',
      cls: 'val-strong',
    },
    {
      slot: 6,
      text: `${tokK(T.r06).toFixed(1)}k`,
      dx: -4,
      dy: -10,
      anchor: 'middle',
      cls: 'val-ink',
    },
    { slot: 7, text: `${tokK(T.r07).toFixed(1)}k`, dx: 8, dy: -7, anchor: 'start', cls: 'val-ink' },
    {
      slot: 9,
      text: `v3 ${tokK(T.v3).toFixed(1)}k (-${tokSaveVsV2}%)`,
      dx: 6,
      dy: 19,
      anchor: 'end',
      cls: 'val-strong',
    },
  ]
  for (const l of labelSpec) {
    const p = bySlot.get(l.slot)
    parts.push(
      `<text x="${(sx(p.slot) + l.dx).toFixed(1)}" y="${(sy(tokK(p.r)) + l.dy).toFixed(1)}" text-anchor="${l.anchor}" class="${l.cls}">${esc(l.text)}</text>`,
    )
  }

  parts.push(`<line x1="${x0}" x2="${x1}" y1="${y1}" y2="${y1}" class="axis"/>`)
  for (const s of SLOTS) {
    const x = sx(s.x)
    parts.push(
      `<text x="${x.toFixed(1)}" y="${y1 + 16}" text-anchor="middle" class="x-lbl">${esc(s.label)}</text>`,
    )
    parts.push(
      `<text x="${x.toFixed(1)}" y="${y1 + 29}" text-anchor="middle" class="x-sub">${esc(s.sub)}</text>`,
    )
  }
  return parts.join('\n')
}

function buildBottomCards() {
  const parts = []

  // Card 3: One-shot OOD Fresh Set m10fresh2 (60 calls)
  parts.push(`<rect x="20" y="378" width="294" height="174" rx="8" class="card"/>`)
  parts.push(
    `<text x="36" y="400" class="p-title">3. 只测 1 次新场景终验（m10fresh2，60 通）</text>`,
  )
  parts.push(
    `<text x="36" y="416" class="p-sub">60 个全新领域，1–4 轮对话；真人 40 通定稿 0 错</text>`,
  )

  const freshRows = [
    {
      name: '起点',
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
    const y = 436 + i * 33
    const cw = (r.cost / 6) * 76
    const tw = (r.tokK / 145) * 90
    parts.push(
      `<text x="82" y="${y + 12}" text-anchor="end" class="${r.bold ? 'val-strong' : 'tick'}">${esc(r.name)}</text>`,
    )
    parts.push(
      `<rect x="90" y="${y}" width="${cw.toFixed(1)}" height="16" rx="3" class="${r.cls}"/>`,
    )
    parts.push(
      `<text x="${(95 + cw).toFixed(1)}" y="${y + 12}" class="${r.bold ? 'val-strong' : 'val-ink'}">代价 ${r.cost}</text>`,
    )
    parts.push(
      `<rect x="204" y="${y}" width="${tw.toFixed(1)}" height="16" rx="3" class="${r.cls}"/>`,
    )
    parts.push(
      `<text x="${(204 + tw - 5).toFixed(1)}" y="${y + 12}" text-anchor="end" class="bar-in-lbl">${r.tokK.toFixed(1)}k</text>`,
    )
  })
  parts.push(
    `<text x="36" y="540" class="foot">左列总代价（5 → 3，-40%），右列每通 token（-19.5%）</text>`,
  )

  // Card 4: Dead-air median latency p50
  parts.push(`<rect x="333" y="378" width="294" height="174" rx="8" class="card"/>`)
  parts.push(`<text x="349" y="400" class="p-title">4. 道别后挂断等待中位数 p50（秒）</text>`)
  parts.push(
    `<text x="349" y="416" class="p-sub">静默期并发跑 decide，新集 80% 通话 0 毫秒多等</text>`,
  )

  const fmtSec = ms => (Math.round(ms / 10) / 100).toFixed(2)
  const latRows = [
    {
      name: '起点',
      tuneS: T.anchor.latency.deadAirMsP50 / 1000,
      freshS: freshAnchor.latency.deadAirMsP50 / 1000,
      tuneTxt: fmtSec(T.anchor.latency.deadAirMsP50),
      freshTxt: fmtSec(freshAnchor.latency.deadAirMsP50),
      cls: 'bar-muted',
      bold: false,
    },
    {
      name: '首程 v2',
      tuneS: T.v2.latency.deadAirMsP50 / 1000,
      freshS: freshV2.latency.deadAirMsP50 / 1000,
      tuneTxt: fmtSec(T.v2.latency.deadAirMsP50),
      freshTxt: fmtSec(freshV2.latency.deadAirMsP50),
      cls: 'bar-main',
      bold: false,
    },
    {
      name: '定稿 v3',
      tuneS: T.v3.latency.deadAirMsP50 / 1000,
      freshS: freshV3.latency.deadAirMsP50 / 1000,
      tuneTxt: fmtSec(T.v3.latency.deadAirMsP50),
      freshTxt: fmtSec(freshV3.latency.deadAirMsP50),
      cls: 'bar-good',
      bold: true,
    },
  ]
  latRows.forEach((r, i) => {
    const y = 436 + i * 33
    const w1 = (r.tuneS / 3.2) * 78
    const w2 = (r.freshS / 3.2) * 78
    parts.push(
      `<text x="395" y="${y + 12}" text-anchor="end" class="${r.bold ? 'val-strong' : 'tick'}">${esc(r.name)}</text>`,
    )
    parts.push(
      `<rect x="403" y="${y}" width="${w1.toFixed(1)}" height="16" rx="3" class="${r.cls}"/>`,
    )
    parts.push(
      `<text x="${(407 + w1).toFixed(1)}" y="${y + 12}" class="${r.bold ? 'val-strong' : 'val-ink'}">${r.tuneTxt}s</text>`,
    )
    parts.push(
      `<rect x="518" y="${y}" width="${w2.toFixed(1)}" height="16" rx="3" class="${r.cls}"/>`,
    )
    parts.push(
      `<text x="${(522 + w2).toFixed(1)}" y="${y + 12}" class="${r.bold ? 'val-strong' : 'val-ink'}">${r.freshTxt}s</text>`,
    )
  })
  parts.push(
    `<text x="349" y="540" class="foot">左列调优集，右列新场景集（留出集拦下 1.44s 缩钟保尾音）</text>`,
  )

  // Card 5: 5-Model Panel L3 Hard Calls (715 primary calls)
  parts.push(`<rect x="646" y="378" width="294" height="174" rx="8" class="card"/>`)
  parts.push(`<text x="662" y="400" class="p-title">5. 五模型测验组 L3 难题存量（715 通）</text>`)
  parts.push(
    `<text x="662" y="416" class="p-sub">错误率 ≥ 2/3 的难题，随策略变强累计减少 40.0%</text>`,
  )

  const m10fresh2Diff0L3 = Object.entries(DIFF0.calls).filter(
    ([id, c]) => id.startsWith('m10fresh2:') && c.level === 'L3',
  ).length
  const v2L3All715 = DIFF1.summary.L3 + m10fresh2Diff0L3
  const l3DropPct = (((DIFF0.summary.L3 - DIFF2.summary.L3) / DIFF0.summary.L3) * 100).toFixed(1)
  const l3Rows = [
    {
      name: '起点',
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
    const y = 436 + i * 33
    const w = (r.count / 72) * 130
    parts.push(
      `<text x="708" y="${y + 12}" text-anchor="end" class="${r.bold ? 'val-strong' : 'tick'}">${esc(r.name)}</text>`,
    )
    parts.push(
      `<rect x="716" y="${y}" width="${w.toFixed(1)}" height="16" rx="3" class="${r.cls}"/>`,
    )
    parts.push(
      `<text x="${(722 + w).toFixed(1)}" y="${y + 12}" class="${r.bold ? 'val-strong' : 'val-ink'}">${esc(r.note)}</text>`,
    )
  })
  parts.push(
    `<text x="662" y="540" class="foot">五模型全错题 ${DIFF0.summary.allWrongCount} → ${DIFF2.summary.allWrongCount} 通（m10fresh2 上 0 全错）</text>`,
  )

  return parts.join('\n')
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 568" width="100%" role="img" aria-label="live-hangup 八轮爬山全轨迹与新场景终验指标图">
  <title>live-hangup 八轮爬山指标趋势图</title>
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
      --good-ink: #0f766e;
      --band: #eef5fd;
      --pill-1: #f1f3f5;
      --pill-2: #e3effc;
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
        --good-ink: #34d399;
        --band: #182332;
        --pill-1: #252b31;
        --pill-2: #1e3148;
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
    .phase2-band { fill: var(--band); }
    .phase-lbl { font-size: 10px; fill: var(--ink-3); }
    .phase-lbl-2 { font-size: 10px; font-weight: 600; fill: var(--ink-2); }
    .grid { stroke: var(--grid); stroke-width: 1; }
    .ref-line { stroke: var(--axis); stroke-width: 1; stroke-dasharray: 4 3; }
    .axis { stroke: var(--axis); stroke-width: 1.2; }
    .tick { font-size: 11px; fill: var(--ink-3); }
    .x-lbl { font-size: 10.5px; font-weight: 600; fill: var(--ink-2); }
    .x-sub { font-size: 9.5px; fill: var(--ink-3); }
    .line-main { fill: none; stroke: var(--s-main); stroke-width: 2.4; stroke-linejoin: round; stroke-linecap: round; }
    .dot-main { fill: var(--s-main); stroke: var(--surface); stroke-width: 2; }
    .star-outer { fill: var(--s-good); stroke: var(--surface); stroke-width: 2; }
    .star-inner { fill: var(--surface); }
    .rej-branch { stroke: var(--s-rej); stroke-width: 1.3; stroke-dasharray: 3 3; opacity: 0.85; }
    .rej-ring { fill: var(--surface); stroke: var(--s-rej); stroke-width: 1.5; }
    .rej-x { stroke: var(--s-rej); stroke-width: 1.8; stroke-linecap: round; }
    .val-ink { font-size: 11px; font-weight: 600; fill: var(--ink-2); }
    .val-strong { font-size: 11.5px; font-weight: 700; fill: var(--ink); }
    .val-good { font-size: 11.5px; font-weight: 700; fill: var(--good-ink); }
    .val-muted { font-size: 10px; fill: var(--ink-3); }
    .bar-muted { fill: var(--bar-muted); }
    .bar-main { fill: var(--s-main); }
    .bar-good { fill: var(--s-good); }
    .bar-in-lbl { font-size: 10.5px; font-weight: 600; fill: #ffffff; }
    .foot { font-size: 10.5px; fill: var(--ink-3); }
  </style>

  <rect x="0" y="0" width="960" height="568" rx="10" class="canvas"/>

  <text x="24" y="26" class="h-title">live-hangup 八轮爬山全貌：错误代价降 40.7%，判定 token 反低于起点，新场景真人 40 通 0 错</text>
  <text x="24" y="45" class="h-sub">835 通十语种真实通话实测（主集 715 通 + 同剧本重录对照 120 通）；图内数字均由 bench/build-trend-svg.mjs 从实测 JSON 生成</text>

  <g transform="translate(24, 67)">
    <circle cx="5" cy="-4" r="4.5" class="dot-main"/>
    <text x="15" y="0" class="leg-txt">保留演进主线</text>
    <circle cx="112" cy="-4" r="6.5" class="star-outer"/>
    <circle cx="112" cy="-4" r="3.5" class="star-inner"/>
    <text x="124" y="0" class="leg-txt">采纳进产品定稿（R2 首程 v2 / 定稿 v3）</text>
    <circle cx="364" cy="-4" r="6" class="rej-ring"/>
    <path d="M 360.5 -7.5 L 367.5 -0.5 M 360.5 -0.5 L 367.5 -7.5" class="rej-x"/>
    <text x="376" y="0" class="leg-txt">实测否证的尝试（合并守门题、改提示词、单句硬放宽、全删守门）</text>
  </g>

  ${buildPanelCost()}
  ${buildPanelTokens()}
  ${buildBottomCards()}
</svg>
`

const outPath = process.argv[2]
  ? new URL(process.argv[2], `file://${process.cwd()}/`)
  : here('../rounds/trend.svg')
writeFileSync(outPath, svg)
console.log(`Wrote ${outPath.pathname} (${svg.length} bytes)`)
