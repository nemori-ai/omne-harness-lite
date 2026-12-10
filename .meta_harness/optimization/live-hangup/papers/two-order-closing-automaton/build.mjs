import { readFileSync, writeFileSync } from 'node:fs'

const outPath = process.argv[2]
if (!outPath) throw new Error('usage: node build.mjs <out.html>')
const here = p => new URL(p, import.meta.url)
const readJson = p => JSON.parse(readFileSync(here(p), 'utf8'))

const MANIFEST = readJson('../../data/manifest.json')
const DIFF0 = readJson('../../data/difficulty.json')
const DIFF1 = readJson('../../data/difficulty-adopted.json')
const ANCHOR_R = readJson('../../rounds/anchor-readings.json')
const SHIP_R = readJson('../../rounds/shipped-readings.json')
const R01 = readJson('../../rounds/2026-12-10-panqiwei-r01-syntax-silence.json')
const R01_HOLD = readJson('../../rounds/2026-12-10-panqiwei-r01-holdout.json')
const R02A = readJson('../../rounds/2026-12-10-panqiwei-r02a-merged-guards.json')
const R02 = readJson('../../rounds/2026-12-10-panqiwei-r02-two-order-automaton.json')
const R03 = readJson('../../rounds/2026-12-10-panqiwei-r03-eager-front-ab.json')
const SHIP_TUNE = readJson('../../rounds/2026-12-10-panqiwei-shipped-tuning.json')
const SHIP_HOLD = readJson('../../rounds/2026-12-10-panqiwei-shipped-holdout.json')
const FRESH_R02 = readJson('../../rounds/2026-12-10-panqiwei-fresh-confirmation.json')
const FRESH_SHIP = readJson('../../rounds/2026-12-10-panqiwei-shipped-fresh.json')
const ABL = readJson('../../rounds/ablation-v2.json')
const CASES = readJson('../../rounds/cases-v2.json')

const assert = (cond, msg) => {
  if (!cond) throw new Error(`Paper assertion failed: ${msg}`)
}

const V3_ADDED_SETS = new Set(['m10tune_r05', 'm10fresh2'])
const setsList = Object.entries(MANIFEST.sets).filter(([k]) => !V3_ADDED_SETS.has(k))
const totalCalls = setsList.reduce((a, [, s]) => a + s.calls, 0)
const r03AbCalls = MANIFEST.sets.m10tune_r03.calls
const primaryCalls = totalCalls - r03AbCalls
const diff0V2Calls = Object.keys(DIFF0.calls).filter(id => !id.startsWith('m10fresh2:')).length
assert(diff0V2Calls === primaryCalls && DIFF1.summary.totalCalls === primaryCalls, 'difficulty panel call count mismatch')
assert(SHIP_R.tuning.all.calls + SHIP_R.holdout.all.calls + SHIP_R.fresh.all.calls === primaryCalls, 'splits do not sum to primaryCalls')
assert(SHIP_R.tuning.difficultySource === 'difficulty-adopted.json', 'shipped-readings must stratify by difficulty-adopted.json')
assert(ABL.rows[0].reading.algorithm.cost === SHIP_R.tuning.all.algorithm.cost, 'ablation shipped row != shipped tuning cost')
assert(FRESH_R02.readings.candidate.all.algorithm.cost === FRESH_SHIP.readings.candidate.all.algorithm.cost, 'fresh r02 vs shipped cost mismatch')
assert(SHIP_TUNE.readings.candidate.all.algorithm.cost === SHIP_R.tuning.all.algorithm.cost, 'shipped tuning compare != shipped readings')
assert(SHIP_HOLD.readings.candidate.all.algorithm.cost === SHIP_R.holdout.all.algorithm.cost, 'shipped holdout compare != shipped readings')

const tuneAnchorAll = ANCHOR_R.all
const tuneShipAll = SHIP_R.tuning.all
const holdAnchorAll = SHIP_HOLD.readings.parent.all
const holdShipAll = SHIP_R.holdout.all
const freshAnchorAll = FRESH_SHIP.readings.parent.all
const freshShipAll = FRESH_SHIP.readings.candidate.all
const r02aCandAll = R02A.readings.candidate.all
const r02aTokDelta = Math.round(R02A.vsParent.decisionTokensPerCall.mean)

const VALS = {
  setCount: setsList.length,
  totalCalls,
  primaryCalls,
  r03AbCalls,
  tuningCalls: tuneShipAll.calls,
  holdoutCalls: holdShipAll.calls,
  freshCalls: freshShipAll.calls,
  allWrongBefore: DIFF0.summary.allWrongCount,
  diffBeforeL3: DIFF0.summary.L3,
  diffAfterL3: DIFF1.summary.L3,
  tuneAnchorCost: tuneAnchorAll.algorithm.cost,
  tuneShipCost: tuneShipAll.algorithm.cost,
  tuneAnchorEarly: tuneAnchorAll.algorithm.early,
  tuneShipEarly: tuneShipAll.algorithm.early,
  tuneAnchorMissed: tuneAnchorAll.algorithm.missed,
  tuneShipMissed: tuneShipAll.algorithm.missed,
  tuneAnchorP50: tuneAnchorAll.latency.deadAirMsP50,
  tuneShipP50: tuneShipAll.latency.deadAirMsP50,
  holdAnchorCost: holdAnchorAll.algorithm.cost,
  holdShipCost: holdShipAll.algorithm.cost,
  holdShipMissed: holdShipAll.algorithm.missed,
  holdAnchorRecall: holdAnchorAll.algorithm.recall,
  holdShipRecall: holdShipAll.algorithm.recall,
  holdAnchorP50: holdAnchorAll.latency.deadAirMsP50,
  holdShipP50: holdShipAll.latency.deadAirMsP50,
  freshAnchorCost: freshAnchorAll.algorithm.cost,
  freshShipCost: freshShipAll.algorithm.cost,
  freshShipEarly: freshShipAll.algorithm.early,
  freshShipMissed: freshShipAll.algorithm.missed,
  freshShipRight: freshShipAll.algorithm.right,
  freshShipExtErr: freshShipAll.product.externalAgentErrorPer100Calls,
  freshLatDiffAbs: Math.abs(Math.round(FRESH_SHIP.vsParent.latencyMs.mean)),
  freshLatLo: Math.round(FRESH_SHIP.vsParent.latencyMs.ci95[0]),
  freshLatHi: Math.round(FRESH_SHIP.vsParent.latencyMs.ci95[1]),
  freshAnchorP50: freshAnchorAll.latency.deadAirMsP50,
  freshShipP50: freshShipAll.latency.deadAirMsP50,
  freshAnchorP90: freshAnchorAll.latency.deadAirMsP90,
  freshShipP90: freshShipAll.latency.deadAirMsP90,
  r01TuneLatDiff: Math.round(R01.vsParent.latencyMs.mean),
  r01TuneLatLo: Math.round(R01.vsParent.latencyMs.ci95[0]),
  r01TuneLatHi: Math.round(R01.vsParent.latencyMs.ci95[1]),
  r01HoldLatDiff: Math.round(R01_HOLD.vsParent.latencyMs.mean),
  r02aCost: r02aCandAll.algorithm.cost,
  r02aEarly: r02aCandAll.algorithm.early,
  r02aMissed: r02aCandAll.algorithm.missed,
  r02aTokDiff: `${r02aTokDelta >= 0 ? '+' : ''}${r02aTokDelta.toLocaleString('en-US')}`,
  r02TuneCost: R02.readings.candidate.all.algorithm.cost,
  r02TuneCiLo: R02.vsParent.quality.ci95[0].toFixed(3),
  r02TuneCiHi: R02.vsParent.quality.ci95[1].toFixed(3),
  r02HoldCiLo: SHIP_HOLD.vsParent.quality.ci95[0].toFixed(3),
  r02HoldCiHi: SHIP_HOLD.vsParent.quality.ci95[1].toFixed(3),
  r03CiLo: R03.vsParent.quality.ci95[0].toFixed(3),
  r03CiHi: R03.vsParent.quality.ci95[1].toFixed(3),
  tuneTokAdded: (tuneShipAll.resources.decisionInputTokensPerCallPreHang - tuneAnchorAll.resources.decisionInputTokensPerCallPreHang).toLocaleString('en-US'),
  freshTokAdded: (freshShipAll.resources.decisionInputTokensPerCallPreHang - freshAnchorAll.resources.decisionInputTokensPerCallPreHang).toLocaleString('en-US'),
  tuneUsdAdded: (tuneShipAll.resources.decisionUsdPer100CallsPreHang - tuneAnchorAll.resources.decisionUsdPer100CallsPreHang).toFixed(4),
  freshUsdAdded: (freshShipAll.resources.decisionUsdPer100CallsPreHang - freshAnchorAll.resources.decisionUsdPer100CallsPreHang).toFixed(4),
  totalEarlyCount: CASES.earlyAll.length,
  changedCount: CASES.changedVsAnchor.length,
}

const REFS = {
  schegloff: 'Schegloff, E. A., Sacks, H. (1973). Opening up closings. <i>Semiotica</i>, 8(4). <a href="https://doi.org/10.1515/semi.1973.8.4.289">doi:10.1515/semi.1973.8.4.289</a>',
  sharon2026eot: 'Sharon, R., Arumugam, M., Hacioglu, K., Stolcke, A. (2026). <i>Less can be More: What Aspects of Speech Drive End-of-Turn Detection</i>. <a href="https://arxiv.org/abs/2609.11066v1">arXiv:2609.11066v1</a>',
  sharon2026multi: 'Sharon, R., Hacioglu, K., Stolcke, A. (2026). <i>Towards Multilingual End-of-Turn Detection using Frozen Speech Encoders</i>. <a href="https://arxiv.org/abs/2610.39755v1">arXiv:2610.39755v1</a>',
  xturnix: 'Liu, Z., Duan, Y., Wu, H., et al. (2026). <i>XTurnix: Large-Scale Self-Supervised Turn Control through Two-State Binary Decisions</i>. <a href="https://arxiv.org/abs/2610.04400v1">arXiv:2610.04400v1</a>',
  jevvad: 'Liang, J., Li, N., Wang, L., Huang, T., Xu, M. (2026). <i>JEV-VAD: Efficient Semantic Endpointing via Task-First Conditioning and Decoder-Prefix Pruning</i>. <a href="https://arxiv.org/abs/2611.15362v1">arXiv:2611.15362v1</a>',
  speko: 'Speko Benchmarks (2026). <i>Turn-Taking for Voice Agents: What Actually Works in 2026</i>. <a href="https://speko.com/blog/turn-taking-for-voice-agents">speko.com</a>',
  roark: 'Roark (2026). <i>Testing hangup and end-of-call behavior in voice AI agents</i>. <a href="https://roark.ai/blog/testing-hangup-voice-ai-agents">roark.ai</a>',
  openclaw178808: 'OpenClaw Issue #178808 (2026). <i>Voice call: end_call fires before final TTS audio finishes</i>. <a href="https://github.com/openclaw/openclaw/issues/178808">github.com/openclaw/openclaw/issues/178808</a>',
  fdbench: 'Full-Duplex-Bench v1.5 (ICASSP 2026). <a href="https://arxiv.org/abs/2507.23159v4">arXiv:2507.23159v4</a>',
  sclar: 'Sclar, M., Choi, Y., Tsvetkov, Y., et al. (2023). Quantifying language models\' sensitivity to spurious features in prompt design. <a href="https://arxiv.org/abs/2310.11324">arXiv:2310.11324</a>',
  jang: 'Jang, J., Ye, S., Seo, M. (2022). Can large language models truly understand prompts? A case study with negated prompts. <a href="https://arxiv.org/abs/2209.12711">arXiv:2209.12711</a>',
  decisions: 'OpenAI (2026). <i>Decisions guide & Connect voice to Decisions</i>. <a href="https://developers.openai.com/api/docs/guides/decisions">developers.openai.com</a>',
  np2018: 'Tong, X., Feng, Y., Li, J. J. (2018). Neyman-Pearson classification algorithms and NP ROC. <i>Science Advances</i>, 4(2). <a href="https://arxiv.org/abs/1608.03109">arXiv:1608.03109</a>',
  crc2022: 'Angelopoulos, A. N., Bates, S., Fisch, A., et al. (2022). Conformal risk control. <a href="https://arxiv.org/abs/2208.02814">arXiv:2208.02814</a>',
  rubin: 'Rubin, D. B. (1981). The Bayesian bootstrap. <i>The Annals of Statistics</i>, 9(1), 130–134. <a href="https://doi.org/10.1214/aos/1176345338">doi:10.1214/aos/1176345338</a>',
}

const rawBody = readFileSync(here('./body.md'), 'utf8')
const body = rawBody.replace(/\{v:([A-Za-z0-9_]+)\}/g, (_, k) => {
  assert(Object.hasOwn(VALS, k), `unknown {v:${k}} in body.md`)
  return String(VALS[k])
})
assert(!/\{v:[^}]*\}/.test(body), 'unresolved {v:...} placeholder')

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const cited = []
for (const m of body.matchAll(/\[@([^\]]+)\]/g))
  for (const k of m[1].split(';').map(x => x.trim().replace(/^@/, ''))) if (!cited.includes(k)) cited.push(k)
for (const k of cited) assert(Boolean(REFS[k]), `unknown citation @${k}`)
const unused = Object.keys(REFS).filter(k => !cited.includes(k))
assert(unused.length === 0, `unused REFS: ${unused.join(', ')}`)

const TABLE_ORDER = [...body.matchAll(/^!table (\S+)$/gm)].map(m => m[1])
const FIGURE_ORDER = [...body.matchAll(/^!figure (\S+)$/gm)].map(m => m[1])
const md = t =>
  esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\{表:([a-z0-9]+)\}/g, (_, n) => {
      assert(TABLE_ORDER.includes(n), `missing !table ${n}`)
      return `表 ${TABLE_ORDER.indexOf(n) + 1}`
    })
    .replace(/\{图:([a-z0-9]+)\}/g, (_, n) => {
      assert(FIGURE_ORDER.includes(n), `missing !figure ${n}`)
      return `图 ${FIGURE_ORDER.indexOf(n) + 1}`
    })
    .replace(/\[@([^\]]+)\]/g, (_, ks) => `[${ks.split(';').map(x => x.trim().replace(/^@/, '')).map(k => `<a href="#ref-${cited.indexOf(k) + 1}">${cited.indexOf(k) + 1}</a>`).join(', ')}]`)

let tNo = 0
const tbl = (cap, head, rows) =>
  `<figure class="tbl"><figcaption><b>表 ${++tNo}</b>　${md(cap)}</figcaption><div class="tw"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div></figure>`
let fNo = 0
const fig = (svg, cap) => `<figure class="fig">${svg}<figcaption><b>图 ${++fNo}</b>　${md(cap)}</figcaption></figure>`

const fmtRow = (label, splitLabel, cmp) => {
  const c = cmp.readings.candidate.all
  const q = cmp.vsParent.quality
  const l = cmp.vsParent.latencyMs
  return [
    label,
    splitLabel,
    `${c.algorithm.early} / ${c.algorithm.missed} / ${c.algorithm.right}`,
    `${c.algorithm.cost}（[${q.ci95[0].toFixed(3)}, ${q.ci95[1].toFixed(3)}]）`,
    `${c.latency.deadAirMsP50} ms（${Math.round(l.mean)} ms）`,
    c.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
    `<code>${esc(cmp.verdict.decision)}</code>`,
  ]
}

const TABLES = {
  datasets: () =>
    tbl(
      '全部 11 套已录真实通话数据集构成、切片归属与开发重叠（直接生成自 data/manifest.json）',
      ['套名', '切片', '通数', '语种覆盖', '交代文件', '开发重叠与用途'],
      setsList.map(([name, s]) => [
        `<code>${esc(name)}</code>`,
        `<code>${esc(s.split ?? 'tuning')}</code>`,
        s.calls,
        Object.entries(s.languages).map(([l, n]) => `${l}:${n}`).join(' '),
        `<code>${esc(s.instructions.replace('instructions/', ''))}</code>`,
        esc(
          name === 'm10fresh'
            ? '0% 重叠（预先登记后录制，只读 1/1 次）'
            : name === 'm10hold'
              ? '独立模板家族留出（累计查看 4/5 次）'
              : `100% 调优（${s.role2163}）`,
        ),
      ]),
    ),
  rounds: () =>
    tbl(
      '三轮爬山与新鲜集终验配对结果汇总（全部直接读取自 rounds/*.json 机器判定输出）',
      ['阶段 / 候选', '评估集', '误挂 / 漏挂 / 挂对', '总代价（每通差 95% 区间）', '挂断时延 p50（配对差）', '判定 token/通', 'compare.mjs 机器判定'],
      [
        [
          '锚点基线',
          `tuning ${tuneAnchorAll.calls}`,
          `${tuneAnchorAll.algorithm.early} / ${tuneAnchorAll.algorithm.missed} / ${tuneAnchorAll.algorithm.right}`,
          `${tuneAnchorAll.algorithm.cost}（基线）`,
          `${tuneAnchorAll.latency.deadAirMsP50} ms`,
          tuneAnchorAll.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
          '<code>anchor</code>',
        ],
        fmtRow('第一轮 r01（句法静默钟）', `tuning ${R01.work.calls}`, R01),
        fmtRow('第二轮备选 r02a（合并析取守门题）', `tuning ${R02A.work.calls}`, R02A),
        fmtRow('第二轮 r02（压缩导语权重）', `tuning ${R02.work.calls}`, R02),
        fmtRow('第三轮 r03（放宽交代第 2 阶实测）', `m10tune ${R03.work.calls}`, R03),
        fmtRow('收口定稿 shipped（原题文权重 vs 锚点）', `tuning ${SHIP_TUNE.work.calls}`, SHIP_TUNE),
        fmtRow('收口定稿 shipped（跨家族留出 vs 锚点）', `holdout ${SHIP_HOLD.work.calls}（4/5）`, SHIP_HOLD),
        fmtRow('新鲜集只读一次（登记 r02 vs 锚点）', `fresh ${FRESH_R02.work.calls}（1/1）`, FRESH_R02),
        fmtRow('新鲜集只读一次（定稿原题文权重 vs 锚点）', `fresh ${FRESH_SHIP.work.calls}（1/1）`, FRESH_SHIP),
      ],
    ),
  ablation: () =>
    tbl(
      '定稿方案在 535 通调优集上的逐部件消融（生成自 rounds/ablation-v2.json）',
      ['消融变体', '误挂', '漏挂', '挂对', '总代价', '精确率', '召回率', '回答被截断', '时延 p50', '判定 token/通'],
      ABL.rows.map(r => [
        r.id === 'shipped' ? `<b>${esc(r.label)}</b>` : esc(r.label),
        r.reading.algorithm.early,
        r.reading.algorithm.missed,
        r.reading.algorithm.right,
        `<b>${r.reading.algorithm.cost}</b>`,
        `${r.reading.algorithm.precision}%`,
        `${r.reading.algorithm.recall}%`,
        `${r.reading.product.modelReplyCutPer100Hangups}%`,
        `${r.reading.latency.deadAirMsP50} ms`,
        r.reading.resources.decisionInputTokensPerCallPreHang.toLocaleString('en-US'),
      ]),
    ),
  languages: () => {
    const langs = Object.keys(SHIP_R.fresh.byLanguage).sort()
    return tbl(
      '十种语音语言在调优、留出与新鲜三切片上的定稿表现（生成自 rounds/shipped-readings.json）',
      ['语种', '调优（通 / 误 / 漏 / 代价）', '留出（通 / 误 / 漏 / 代价）', '新鲜（通 / 误 / 漏 / 代价）', '新鲜集时延 p50'],
      langs.map(l => {
        const t = SHIP_R.tuning.byLanguage[l]
        const h = SHIP_R.holdout.byLanguage[l]
        const f = SHIP_R.fresh.byLanguage[l]
        return [
          `<code>${esc(l)}</code>`,
          `${t.calls} / ${t.algorithm.early} / ${t.algorithm.missed} / ${t.algorithm.cost}`,
          `${h.calls} / ${h.algorithm.early} / ${h.algorithm.missed} / ${h.algorithm.cost}`,
          `${f.calls} / ${f.algorithm.early} / ${f.algorithm.missed} / <b>${f.algorithm.cost}</b>`,
          f.latency.deadAirMsP50 === null ? '—' : `${f.latency.deadAirMsP50} ms`,
        ]
      }),
    )
  },
  diffuser: () => {
    const rows = []
    for (const [spName, sp] of [['tuning 535', SHIP_R.tuning], ['holdout 60', SHIP_R.holdout], ['fresh 60', SHIP_R.fresh]]) {
      for (const [k, f] of [...Object.entries(sp.byDifficulty), ...Object.entries(sp.byUserClass)]) {
        rows.push([
          spName,
          `<code>${esc(k)}</code>`,
          f.calls,
          `${f.algorithm.early} / ${f.algorithm.missed} / ${f.algorithm.right}`,
          f.algorithm.cost,
          `${f.algorithm.precision ?? '—'}% / ${f.algorithm.recall ?? '—'}%`,
          `${f.latency.deadAirMsP50 ?? '—'} ms`,
        ])
      }
    }
    return tbl('按采纳后重测难度等级（difficulty-adopted.json）与用户类别分拆的定稿读数', ['切片', '分层', '通数', '误 / 漏 / 对', '代价', '精确率 / 召回率', '时延 p50'], rows)
  },
  early: () =>
    tbl(
      '全部 655 通主测评集中定稿方案发生的 8 通误挂逐例清单（留出集与新鲜集均为 0 通；生成自 rounds/cases-v2.json）',
      ['切片', '通话编号', '语种 / 类型', '剧本原句', '语音识别听到的片段'],
      CASES.earlyAll.map(e => [`<code>${esc(e.split)}</code>`, `<code>${esc(e.call)}</code>`, `${esc(e.lang)} / ${esc(e.kind)}`, esc(e.text ?? ''), esc(e.heard ?? '')]),
    ),
  rescued: () =>
    tbl(
      '相对锚点版本发生结局变化的全部 16 通清单（生成自 rounds/cases-v2.json）',
      ['切片', '通话编号', '语种 / 用户类别', '锚点 → 定稿', '涉及语句'],
      CASES.changedVsAnchor.map(c => [`<code>${esc(c.split)}</code>`, `<code>${esc(c.call)}</code>`, `${esc(c.lang)} / ${esc(c.userClass)}`, `<code>${esc(c.from)} → ${esc(c.to)}</code>`, esc(c.text)]),
    ),
  solvability: () => {
    const entries = Object.entries(SHIP_R.fresh.solvability)
    return tbl(
      '新鲜集（60 通）各「语言 × 采纳后难度」格子的被解决性与样本量核查（生成自 rounds/shipped-readings.json）',
      ['语言 / 难度格', '通数', '样本量状态', '残余错数', '错率', '是否零错饱和', '低区分度占比'],
      entries.map(([k, v]) => [
        `<code>${esc(k)}</code>`,
        v.calls,
        esc(v.sampleStatus),
        v.errors,
        `${v.errorRatePct}%`,
        v.solved ? '是' : '否',
        `${v.lowDiscriminationPct}%`,
      ]),
    )
  },
}

const FIGURES = {
  splits: () => {
    const items = [
      [`调优集 (${tuneShipAll.calls})`, tuneAnchorAll.algorithm.costPerCall, tuneShipAll.algorithm.costPerCall, tuneAnchorAll.latency.deadAirMsP50, tuneShipAll.latency.deadAirMsP50],
      [`留出集 (${holdShipAll.calls})`, holdAnchorAll.algorithm.costPerCall, holdShipAll.algorithm.costPerCall, holdAnchorAll.latency.deadAirMsP50, holdShipAll.latency.deadAirMsP50],
      [`新鲜集 (${freshShipAll.calls})`, freshAnchorAll.algorithm.costPerCall, freshShipAll.algorithm.costPerCall, freshAnchorAll.latency.deadAirMsP50, freshShipAll.latency.deadAirMsP50],
    ]
    const bars = items
      .map(([name, c0, c1, l0, l1], i) => {
        const y = 42 + i * 68
        const w0 = Math.round(c0 * 620)
        const w1 = Math.round(c1 * 620)
        const lw0 = Math.round((l0 / 3200) * 220)
        const lw1 = Math.round((l1 / 3200) * 220)
        return `<text x="12" y="${y + 16}" font-size="12" font-weight="600" fill="currentColor">${esc(name)}</text>
        <rect x="115" y="${y}" width="${w0}" height="14" rx="3" fill="#94a3b8"/>
        <text x="${121 + w0}" y="${y + 11}" font-size="11" fill="currentColor">锚点 ${c0.toFixed(3)}</text>
        <rect x="115" y="${y + 18}" width="${w1}" height="14" rx="3" fill="#0f766e"/>
        <text x="${121 + w1}" y="${y + 29}" font-size="11" font-weight="600" fill="currentColor">定稿 ${c1.toFixed(3)}</text>
        <rect x="420" y="${y}" width="${lw0}" height="14" rx="3" fill="#94a3b8"/>
        <text x="${426 + lw0}" y="${y + 11}" font-size="11" fill="currentColor">${l0} ms</text>
        <rect x="420" y="${y + 18}" width="${lw1}" height="14" rx="3" fill="#1d4ed8"/>
        <text x="${426 + lw1}" y="${y + 29}" font-size="11" font-weight="600" fill="currentColor">${l1} ms</text>`
      })
      .join('\n')
    const svg = `<svg viewBox="0 0 720 255" width="100%" role="img" aria-label="三大切片每通代价与挂断时延对比">
      <text x="115" y="22" font-size="12" font-weight="700" fill="currentColor">每通代价（越低越好）</text>
      <text x="420" y="22" font-size="12" font-weight="700" fill="currentColor">挂断死寂时延中位数 p50（越短越好）</text>
      ${bars}
    </svg>`
    return fig(svg, '锚点版本与定稿方案在调优集、十语种留出集与只读一次新鲜集上的每通代价（左）及挂断死寂时延中位数（右）对比')
  },
  difficulty: () => {
    const dropPct = (((DIFF0.summary.L3 - DIFF1.summary.L3) / DIFF0.summary.L3) * 100).toFixed(1)
    const lvls = [
      ['L1 易 (<1/3 错)', DIFF0.summary.L1, DIFF1.summary.L1, '#0f766e'],
      ['L2 中 (1/3..2/3)', DIFF0.summary.L2, DIFF1.summary.L2, '#b45309'],
      ['L3 难 (≥2/3 错)', DIFF0.summary.L3, DIFF1.summary.L3, '#b91c1c'],
    ]
    const rows = lvls
      .map(([name, b0, b1, col], i) => {
        const y = 38 + i * 62
        const w0 = Math.round((b0 / 560) * 440)
        const w1 = Math.round((b1 / 560) * 440)
        return `<text x="12" y="${y + 15}" font-size="12" font-weight="600" fill="currentColor">${esc(name)}</text>
        <rect x="150" y="${y}" width="${w0}" height="14" rx="3" fill="#94a3b8"/>
        <text x="${156 + w0}" y="${y + 11}" font-size="11" fill="currentColor">采纳前 ${b0} 通</text>
        <rect x="150" y="${y + 18}" width="${w1}" height="14" rx="3" fill="${col}"/>
        <text x="${156 + w1}" y="${y + 29}" font-size="11" font-weight="600" fill="currentColor">采纳后 ${b1} 通</text>`
      })
      .join('\n')
    const svg = `<svg viewBox="0 0 680 230" width="100%" role="img" aria-label="五模型测验组采纳前后难度分布变化">
      <text x="150" y="20" font-size="12" font-weight="700" fill="currentColor">${primaryCalls} 通主测评集在五模型测验组下的难度迁移（L3 难题减少 ${dropPct}%）</text>
      ${rows}
    </svg>`
    return fig(svg, '五模型测验组（panel-v1-2026-12-10）在策略采纳前后对主测评集重测的难度等级迁移')
  },
}

const htmlParts = []
let title = ''
for (const block of body.trim().split(/\n\n+/)) {
  if (block.startsWith('# ')) {
    title = block.slice(2).trim()
    htmlParts.push(`<h1>${esc(title)}</h1>`)
  } else if (block.startsWith('!sub ')) htmlParts.push(`<p class="sub">${esc(block.slice(5))}</p>`)
  else if (block.startsWith('!meta ')) htmlParts.push(`<p class="meta">${esc(block.slice(6))}</p>`)
  else if (block.startsWith('!abstract ')) htmlParts.push(`<div class="abs"><b>摘要。</b>${md(block.slice(10))}</div>`)
  else if (block.startsWith('## ')) htmlParts.push(`<h2>${esc(block.slice(3))}</h2>`)
  else if (block.startsWith('!table ')) {
    const n = block.slice(7).trim()
    assert(Boolean(TABLES[n]), `no generator for !table ${n}`)
    htmlParts.push(TABLES[n]())
  } else if (block.startsWith('!figure ')) {
    const n = block.slice(8).trim()
    assert(Boolean(FIGURES[n]), `no generator for !figure ${n}`)
    htmlParts.push(FIGURES[n]())
  } else if (block === '!refs') {
    htmlParts.push(`<ol class="refs">${cited.map((k, i) => `<li id="ref-${i + 1}">${REFS[k]}</li>`).join('')}</ol>`)
  } else if (block.startsWith('- ')) {
    const lis = block.split('\n').map(l => `<li>${md(l.replace(/^\s*-\s+/, ''))}</li>`).join('')
    htmlParts.push(`<ul>${lis}</ul>`)
  } else if (/^\d+\.\s/.test(block)) {
    const lis = block.split('\n').filter(l => /^\d+\.\s/.test(l)).map(l => `<li>${md(l.replace(/^\d+\.\s+/, ''))}</li>`).join('')
    htmlParts.push(`<ol>${lis}</ol>`)
  } else htmlParts.push(`<p>${md(block)}</p>`)
}

const doc = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
:root{--bg:#fafaf9;--fg:#1c1917;--muted:#57534e;--card:#ffffff;--line:#e7e5e4;--accent:#0f766e}
@media(prefers-color-scheme:dark){:root{--bg:#141413;--fg:#f5f5f4;--muted:#a8a29e;--card:#1f1e1d;--line:#292524;--accent:#2dd4bf}}
body{max-width:940px;margin:0 auto;padding:40px 20px 80px;background:var(--bg);color:var(--fg);font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
h1{font-size:1.75rem;line-height:1.3;margin-bottom:.3rem}
h2{font-size:1.25rem;margin-top:2.2rem;border-bottom:1px solid var(--line);padding-bottom:.3rem}
.sub,.meta{color:var(--muted);margin:.2rem 0}
.abs{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:16px 20px;margin:20px 0}
figure{margin:22px 0;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:14px 16px}
figcaption{font-size:.9rem;color:var(--muted);margin-bottom:8px}
.tw{overflow-x:auto}
table{width:100%;border-collapse:collapse;font-size:.86rem}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.84em}
a{color:var(--accent)}
</style></head><body>${htmlParts.join('\n')}</body></html>\n`

writeFileSync(outPath, doc)
console.log(`Built ${outPath} (${doc.length} bytes, ${tNo} tables, ${fNo} figures, ${cited.length} refs; all assertions passed)`)
