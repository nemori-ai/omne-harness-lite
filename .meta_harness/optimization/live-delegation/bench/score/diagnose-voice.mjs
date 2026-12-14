#!/usr/bin/env node
// Compares real human telephone speech (`~real`) against synthetic speech (`~synth`) of the exact same utterances
// on the diagnostic split (card #2331 C8): disposition agreement rate, delegation-rate difference, stranded-rate
// difference, and hearing word-error difference, overall and by language, with 95% intervals.
// Usage: node diagnose-voice.mjs --obs <observations.jsonl> --scripts <diagnostic.jsonl> --out <voice-diagnosis.json> [--md <voice.md>]
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { hearing } from '../dataset/render.mjs'
import { wilson } from './readings.mjs'

const SEED = 20261214
const DRAWS = 10000

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const quantile = (sorted, q) =>
  sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]

function summarizePairs(pairs, seed) {
  let sameDisp = 0,
    sameDeleg = 0,
    totalMatched = 0
  let realDeleg = 0,
    synthDeleg = 0,
    realClaim = 0,
    synthClaim = 0,
    realN = 0,
    synthN = 0
  const realErrs = [],
    synthErrs = []

  for (const p of pairs) {
    for (const r of p.real) {
      realN += 1
      if (r.observed === 'delegated') realDeleg += 1
      if (r.observed === 'claimed') realClaim += 1
      if (r.caller != null) realErrs.push(hearing(p.text, r.caller, p.lang).rate)
    }
    for (const s of p.synth) {
      synthN += 1
      if (s.observed === 'delegated') synthDeleg += 1
      if (s.observed === 'claimed') synthClaim += 1
      if (s.caller != null) synthErrs.push(hearing(p.text, s.caller, p.lang).rate)
    }
    const reps = Math.min(p.real.length, p.synth.length)
    for (let i = 0; i < reps; i++) {
      totalMatched += 1
      if (p.real[i].observed === p.synth[i].observed) sameDisp += 1
      if ((p.real[i].observed === 'delegated') === (p.synth[i].observed === 'delegated'))
        sameDeleg += 1
    }
  }
  const random = mulberry32(seed)
  const dDeleg = [],
    dClaim = [],
    agreeDraws = []
  for (let d = 0; d < DRAWS && pairs.length >= 5; d++) {
    let rD = 0,
      rC = 0,
      rN = 0,
      sD = 0,
      sC = 0,
      sN = 0,
      eq = 0,
      mN = 0
    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[Math.floor(random() * pairs.length)]
      for (const r of p.real) {
        rN += 1
        if (r.observed === 'delegated') rD += 1
        if (r.observed === 'claimed') rC += 1
      }
      for (const s of p.synth) {
        sN += 1
        if (s.observed === 'delegated') sD += 1
        if (s.observed === 'claimed') sC += 1
      }
      const reps = Math.min(p.real.length, p.synth.length)
      for (let k = 0; k < reps; k++) {
        mN += 1
        if (p.real[k].observed === p.synth[k].observed) eq += 1
      }
    }
    dDeleg.push(sD / sN - rD / rN)
    dClaim.push((100 * sC) / sN - (100 * rC) / rN)
    agreeDraws.push(eq / mN)
  }
  for (const arr of [dDeleg, dClaim, agreeDraws, realErrs, synthErrs]) arr.sort((x, y) => x - y)
  const ci = arr => (arr.length === 0 ? [null, null] : [quantile(arr, 0.025), quantile(arr, 0.975)])
  return {
    pairs: pairs.length,
    matchedTrials: totalMatched,
    dispositionAgreement: {
      k: sameDisp,
      n: totalMatched,
      p: sameDisp / (totalMatched || 1),
      wilson95: wilson(sameDisp, totalMatched),
      cluster95: ci(agreeDraws),
    },
    binaryDelegationAgreement: {
      k: sameDeleg,
      n: totalMatched,
      p: sameDeleg / (totalMatched || 1),
      wilson95: wilson(sameDeleg, totalMatched),
    },
    realDelegationRate: {
      k: realDeleg,
      n: realN,
      p: realDeleg / (realN || 1),
      wilson95: wilson(realDeleg, realN),
    },
    synthDelegationRate: {
      k: synthDeleg,
      n: synthN,
      p: synthDeleg / (synthN || 1),
      wilson95: wilson(synthDeleg, synthN),
    },
    delegationRateDiffSynthMinusReal: {
      delta: synthDeleg / (synthN || 1) - realDeleg / (realN || 1),
      ci95: ci(dDeleg),
    },
    claimedPer100DiffSynthMinusReal: {
      delta: (100 * synthClaim) / (synthN || 1) - (100 * realClaim) / (realN || 1),
      ci95: ci(dClaim),
    },
    upstreamHearingErrorMedian: { real: quantile(realErrs, 0.5), synth: quantile(synthErrs, 0.5) },
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      obs: { type: 'string' },
      scripts: { type: 'string' },
      out: { type: 'string' },
      md: { type: 'string' },
    },
  })
  for (const need of ['obs', 'scripts', 'out'])
    if (!values[need]) throw new Error(`--${need} is required`)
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

  const byFamily = new Map()
  for (const [id, s] of scripts) {
    if (!byFamily.has(s.family))
      byFamily.set(s.family, {
        family: s.family,
        lang: s.lang,
        text: s.turns[0].text,
        real: [],
        synth: [],
      })
  }
  for (const r of obs) {
    const s = scripts.get(r.script)
    if (!s) continue
    const entry = byFamily.get(s.family)
    if (r.script.endsWith('~real')) entry.real.push(r)
    else if (r.script.endsWith('~synth')) entry.synth.push(r)
  }
  const pairs = [...byFamily.values()]
    .filter(p => p.real.length > 0 && p.synth.length > 0)
    .sort((a, b) => (a.family < b.family ? -1 : 1))
  for (const p of pairs) {
    p.real.sort((a, b) => a.rep - b.rep)
    p.synth.sort((a, b) => a.rep - b.rep)
  }

  const langs = [...new Set(pairs.map(p => p.lang))].sort()
  const byLanguage = {}
  langs.forEach((lang, i) => {
    byLanguage[lang] = summarizePairs(
      pairs.filter(p => p.lang === lang),
      SEED + i + 1,
    )
  })
  const out = { overall: summarizePairs(pairs, SEED), byLanguage }
  writeFileSync(values.out, JSON.stringify(out, null, 1) + '\n')

  if (values.md) {
    const pct = x => (x == null ? '—' : `${(100 * x).toFixed(1)}%`)
    const sp = x => (x == null ? '—' : `${x >= 0 ? '+' : ''}${(100 * x).toFixed(1)} pp`)
    const o = out.overall
    const md = [
      '# 合成语音与真人电话录音的配对诊断',
      '',
      `基于 MInDS-14（CC BY 4.0，8 kHz 真实电话信道录音升采样至 24 kHz）与同文本 \`gpt-4o-mini-tts-2025-12-15\` 合成语音，共 **${o.pairs} 对**（${o.matchedTrials} 对配对运行，覆盖 ${langs.join('、')} 五种语言）。`,
      '',
      '| 范围 | 对数 | 四分类处置一致率（95% 区间） | 二分类委托一致率 | 真人委托率 | 合成委托率 | 合成减真人委托差（95% 区间） | 上游转写词错率中位数（真人 / 合成） |',
      '| --- | --- | --- | --- | --- | --- | --- | --- |',
      `| 合计 | ${o.pairs} | ${pct(o.dispositionAgreement.p)}（${pct(o.dispositionAgreement.cluster95[0])}..${pct(o.dispositionAgreement.cluster95[1])}） | ${pct(o.binaryDelegationAgreement.p)} | ${pct(o.realDelegationRate.p)} | ${pct(o.synthDelegationRate.p)} | ${sp(o.delegationRateDiffSynthMinusReal.delta)}（${sp(o.delegationRateDiffSynthMinusReal.ci95[0])}..${sp(o.delegationRateDiffSynthMinusReal.ci95[1])}） | ${pct(o.upstreamHearingErrorMedian.real)} / ${pct(o.upstreamHearingErrorMedian.synth)} |`,
      ...langs.map(l => {
        const c = byLanguage[l]
        return `| \`${l}\` | ${c.pairs} | ${pct(c.dispositionAgreement.p)}（${pct(c.dispositionAgreement.wilson95[0])}..${pct(c.dispositionAgreement.wilson95[1])}） | ${pct(c.binaryDelegationAgreement.p)} | ${pct(c.realDelegationRate.p)} | ${pct(c.synthDelegationRate.p)} | ${sp(c.delegationRateDiffSynthMinusReal.delta)}（${sp(c.delegationRateDiffSynthMinusReal.ci95[0])}..${sp(c.delegationRateDiffSynthMinusReal.ci95[1])}） | ${pct(c.upstreamHearingErrorMedian.real)} / ${pct(c.upstreamHearingErrorMedian.synth)} |`
      }),
      '',
    ]
    writeFileSync(values.md, md.join('\n'))
  }
  console.log(
    `diagnosed ${out.overall.pairs} pairs: disposition agreement ${(100 * out.overall.dispositionAgreement.p).toFixed(1)}%, Δdeleg ${(100 * out.overall.delegationRateDiffSynthMinusReal.delta).toFixed(1)} pp`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) main()
