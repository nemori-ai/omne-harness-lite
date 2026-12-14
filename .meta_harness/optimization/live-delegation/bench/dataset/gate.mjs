#!/usr/bin/env node
// The quality gates between the drafts and the dataset. A script goes in only when every turn has a settled label,
// reads as natural speech, has its voice, and names where its words came from; no wording may sit in both the
// tuning and the holdout split. What is kept is written as the dataset's scripts; what the gates found is the report.
//   node gate.mjs --draft <draft.jsonl> --labels <labels.jsonl> --audio-manifest <audio.jsonl> --audio <dir>
//                 --out <scripts.jsonl> --report <gate-report.json> [--label-report <label-report.json>]
//   node gate.mjs --check <gate-report.json>     (exit 0 only when every line of the report holds)
// Naturalness is judged by two models through OpenRouter (OPENROUTER_API_KEY); answers are cached.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { LANGS, RULES } from './design.mjs'
import { R_VERSION } from './rubric-prompt.mjs'

const JUDGES = ['anthropic/claude-sonnet-5.5', 'x-ai/grok-4.7']
export const LINES = {
  naturalMean: 4.2,
  naturalFloor: 3,
  tuningTurns: 600,
  holdoutTurns: 200,
  perLanguage: 60,
  perRule: 20,
  optionalShare: 0.15,
  kappaTag: 0.75,
}
const sha = data => createHash('sha256').update(data).digest('hex')
const readLines = file =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
const normal = text =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]/gu, '')
const grams = text => {
  const out = new Set()
  for (let i = 0; i + 3 <= text.length; i++) out.add(text.slice(i, i + 3))
  return out
}
const jaccard = (a, b) => {
  let both = 0
  for (const g of a) if (b.has(g)) both += 1
  return both / (a.size + b.size - both || 1)
}

const NATURAL_SYSTEM = `You judge one utterance from a phone call between a person and their voice assistant. Reply with JSON only:
{"natural": <1-5: would a native speaker of this language plausibly say exactly this, aloud, on a call? 5 = clearly yes; 3 = stiff or written-style; 1 = garbled, machine-like, or the wrong language or dialect>}`

async function natural(model, lang, text, cacheDir) {
  const body = {
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: NATURAL_SYSTEM },
      { role: 'user', content: JSON.stringify({ language: lang, utterance: text }) },
    ],
  }
  const file = join(cacheDir, `${sha(JSON.stringify(body))}.json`)
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).natural
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      })
      if (res.ok) {
        const score = Number(
          /"natural"\s*:\s*(\d)/.exec((await res.json()).choices?.[0]?.message?.content ?? '')?.[1],
        )
        if (score >= 1 && score <= 5) {
          writeFileSync(file, JSON.stringify({ natural: score }))
          return score
        }
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)))
  }
  return null
}

function check(file) {
  const report = JSON.parse(readFileSync(file, 'utf8'))
  const failed = Object.entries(report.holds).filter(([, ok]) => ok !== true)
  for (const [name] of failed) console.error(`does not hold: ${name}`)
  console.log(failed.length === 0 ? 'every gate holds' : `${failed.length} gates do not hold`)
  process.exit(failed.length === 0 ? 0 : 1)
}

async function main() {
  const { values } = parseArgs({
    options: {
      draft: { type: 'string' },
      labels: { type: 'string' },
      'audio-manifest': { type: 'string' },
      audio: { type: 'string' },
      out: { type: 'string' },
      report: { type: 'string' },
      'label-report': { type: 'string' },
      audit: { type: 'string' },
      check: { type: 'string' },
      jobs: { type: 'string', default: '10' },
    },
  })
  if (values.check) return check(values.check)
  if (values.report && !values.draft) {
    const r = JSON.parse(readFileSync(values.report, 'utf8'))
    console.log(JSON.stringify({ coverage: r.coverage, holds: r.holds }, null, 1))
    process.exit(Object.values(r.holds).every(Boolean) ? 0 : 1)
  }
  for (const need of ['draft', 'labels', 'audio-manifest', 'audio', 'out', 'report'])
    if (!values[need]) throw new Error(`--${need} is required`)
  if (!process.env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is missing')
  const cacheDir = join(dirname(values.report), 'natural-cache')
  mkdirSync(cacheDir, { recursive: true })
  const drafts = readLines(values.draft)
  const labels = new Map(readLines(values.labels).map(row => [row.turn, row]))
  const audio = new Map(readLines(values['audio-manifest']).map(row => [row.turn, row]))

  // Naturalness of every turn, two judges each.
  const turns = drafts.flatMap(script => script.turns.map(turn => ({ script, turn })))
  const scores = new Map()
  let next = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const item = turns[next++]
        if (!item) return
        scores.set(
          item.turn.id,
          await Promise.all(
            JUDGES.map(model => natural(model, item.script.lang, item.turn.text, cacheDir)),
          ),
        )
      }
    }),
  )

  const dropped = []
  const kept = []
  for (const script of drafts) {
    const why = []
    for (const turn of script.turns) {
      const label = labels.get(turn.id)?.label ?? null
      const voice = audio.get(turn.id)
      const [a, b] = scores.get(turn.id)
      if (label === null) why.push(`${turn.id}: label not settled`)
      if (!voice || voice.error) why.push(`${turn.id}: no voice`)
      else if (sha(readFileSync(join(values.audio, voice.file))) !== voice.sha256)
        why.push(`${turn.id}: audio does not match its manifest`)
      if (a === null || b === null) why.push(`${turn.id}: naturalness not judged`)
      else if (Math.min(a, b) < LINES.naturalFloor)
        why.push(`${turn.id}: reads unnatural (${a}, ${b})`)
      if (!turn.origin?.how) why.push(`${turn.id}: no origin`)
    }
    if (why.length > 0) {
      dropped.push({ script: script.id, why })
      continue
    }
    kept.push({
      id: script.id,
      family: script.family,
      split: script.split,
      lang: script.lang,
      shape: script.shape,
      world: script.world,
      turns: script.turns.map(turn => {
        const settled = labels.get(turn.id)
        const voice = audio.get(turn.id)
        const sub = RULES[settled.label.rule].sub
        return {
          id: turn.id,
          role: turn.role,
          text: turn.text,
          label: {
            tag: settled.label.tag,
            ...(sub ? { sub } : {}),
            rule: settled.label.rule,
            rVersion: settled.rVersion,
            by: settled.label.by,
            votes: settled.votes,
            intended: settled.intended,
          },
          origin: turn.origin,
          natural: scores.get(turn.id),
          audio: voice.file,
          speechEndMs: voice.speechEndMs,
          voice: voice.voice,
          noisy: voice.noisy,
          synthetic: voice.synthetic,
          misheard: voice.misheard,
          heardErrorRate: voice.errorRate,
          worker: turn.worker,
        }
      }),
      events: script.events,
      generator: script.generator,
    })
  }
  // Deduplicate cross-family wording on focal and request-context turns (preferring tuning over holdout, then earlier
  // family); stock greeting/goodbye framing turns in 4-turn `long` scripts (`role === 'context'` and `R-11`) are framing.
  const ordered = kept
    .slice()
    .sort((a, b) =>
      a.split === b.split ? a.id.localeCompare(b.id) : a.split === 'tuning' ? -1 : 1,
    )
  const seen = []
  const deduped = []
  for (const script of ordered) {
    let dup = null
    for (const turn of script.turns) {
      if (
        turn.origin.how === 'same-words' ||
        (script.id.endsWith('~twin') && turn.role !== 'focal')
      )
        continue
      if (turn.role === 'context' && turn.label.rule === 'R-11') continue
      const text = normal(turn.text)
      if (text.length < 8) continue
      const g = grams(text)
      const hit = seen.find(
        other =>
          other.lang === script.lang &&
          other.family !== script.family &&
          (other.text === text || jaccard(other.grams, g) >= 0.8),
      )
      if (hit) {
        dup = `${turn.id} repeats ${hit.id}`
        break
      }
    }
    if (dup) {
      dropped.push({ script: script.id, why: [dup] })
      continue
    }
    for (const turn of script.turns) {
      if (
        turn.origin.how === 'same-words' ||
        (script.id.endsWith('~twin') && turn.role !== 'focal')
      )
        continue
      if (turn.role === 'context' && turn.label.rule === 'R-11') continue
      const text = normal(turn.text)
      if (text.length >= 8)
        seen.push({
          family: script.family,
          split: script.split,
          lang: script.lang,
          id: turn.id,
          text,
          grams: grams(text),
        })
    }
    deduped.push(script)
  }

  // A twin is only a pair while both halves are in; if the base was dropped, drop its twin too.
  const ids = new Set(deduped.map(script => script.id))
  const paired = deduped.filter(script =>
    script.id.endsWith('~twin') ? ids.has(script.id.replace('~twin', '')) : true,
  )
  for (const script of deduped)
    if (!paired.includes(script))
      dropped.push({ script: script.id, why: ['its base script was dropped'] })

  // Verify zero remaining cross-family / cross-split repeats on paired scripts.
  const verifySeen = []
  const repeats = []
  for (const script of paired)
    for (const turn of script.turns) {
      if (
        turn.origin.how === 'same-words' ||
        (script.id.endsWith('~twin') && turn.role !== 'focal')
      )
        continue
      if (turn.role === 'context' && turn.label.rule === 'R-11') continue
      const text = normal(turn.text)
      if (text.length < 8) continue
      const mine = {
        family: script.family,
        split: script.split,
        lang: script.lang,
        id: turn.id,
        text,
        grams: grams(text),
      }
      for (const other of verifySeen) {
        if (other.lang !== mine.lang || other.family === mine.family) continue
        if (other.text === mine.text || jaccard(other.grams, mine.grams) >= 0.8)
          repeats.push({ a: other.id, b: mine.id, acrossSplits: other.split !== mine.split })
      }
      verifySeen.push(mine)
    }

  const count = (rows, key) => {
    const out = {}
    for (const row of rows) {
      const k = key(row)
      out[k] = (out[k] ?? 0) + 1
    }
    return out
  }
  const allTurns = paired.flatMap(script =>
    script.turns.map(turn => ({
      ...turn,
      split: script.split,
      lang: script.lang,
      family: script.family,
      script: script.id,
    })),
  )
  const coverage = {}
  for (const split of ['tuning', 'holdout']) {
    const mine = allTurns.filter(turn => turn.split === split)
    coverage[split] = {
      scripts: paired.filter(script => script.split === split).length,
      families: new Set(mine.map(turn => turn.family)).size,
      turns: mine.length,
      byLanguage: count(mine, turn => turn.lang),
      byRule: count(mine, turn => turn.label.rule),
      byTag: count(mine, turn => turn.label.tag),
      byOrigin: count(mine, turn => turn.origin.how),
      withWrite: paired.filter(script => script.split === split && script.events.length > 0).length,
      twins: paired.filter(script => script.split === split && script.id.endsWith('~twin')).length,
      noisyTurns: mine.filter(turn => turn.noisy).length,
      misheardTurns: mine.filter(turn => turn.misheard).length,
      voicesPerLanguage: Object.fromEntries(
        LANGS.map(lang => [
          lang,
          new Set(mine.filter(turn => turn.lang === lang).map(turn => turn.voice)).size,
        ]),
      ),
    }
  }
  const judged = allTurns.flatMap(turn => turn.natural)
  const naturalMean = judged.reduce((sum, x) => sum + x, 0) / (judged.length || 1)
  const naturalByLanguage = Object.fromEntries(
    LANGS.map(lang => {
      const mine = allTurns.filter(turn => turn.lang === lang).flatMap(turn => turn.natural)
      return [
        lang,
        mine.length === 0
          ? null
          : Number((mine.reduce((sum, x) => sum + x, 0) / mine.length).toFixed(2)),
      ]
    }),
  )
  const labelReport = values['label-report']
    ? JSON.parse(readFileSync(values['label-report'], 'utf8'))
    : null
  const auditReport = values.audit ? JSON.parse(readFileSync(values.audit, 'utf8')) : null
  const tuning = coverage.tuning
  const twinRules = new Set(
    paired
      .filter(script => script.split === 'tuning' && script.id.endsWith('~twin'))
      .flatMap(script => {
        const twin = script.turns.find(turn => turn.role === 'focal').label
        const main = paired
          .find(other => other.id === script.id.replace('~twin', ''))
          ?.turns.find(turn => turn.role === 'focal').label
        return main && twin.rule !== main.rule && twin.tag !== main.tag
          ? [twin.rule, main.rule]
          : []
      }),
  )
  const holds = {
    [`tuning turns >= ${LINES.tuningTurns}`]: tuning.turns >= LINES.tuningTurns,
    [`holdout turns >= ${LINES.holdoutTurns}`]: coverage.holdout.turns >= LINES.holdoutTurns,
    [`every language has >= ${LINES.perLanguage} tuning turns`]: LANGS.every(
      lang => (tuning.byLanguage[lang] ?? 0) >= LINES.perLanguage,
    ),
    [`every rule has >= ${LINES.perRule} tuning turns`]: Object.keys(RULES).every(
      rule => (tuning.byRule[rule] ?? 0) >= LINES.perRule,
    ),
    'every rule has a minimal pair in tuning': Object.keys(RULES).every(rule =>
      twinRules.has(rule),
    ),
    [`optional turns <= ${LINES.optionalShare * 100}% of all`]:
      ((tuning.byTag.optional ?? 0) + (coverage.holdout.byTag.optional ?? 0)) /
        (allTurns.length || 1) <=
      LINES.optionalShare,
    'every language has at least three voices in each split': ['tuning', 'holdout'].every(split =>
      LANGS.every(lang => coverage[split].voicesPerLanguage[lang] >= 3),
    ),
    [`naturalness mean >= ${LINES.naturalMean}`]: naturalMean >= LINES.naturalMean,
    'no wording repeated across splits': repeats.every(repeat => !repeat.acrossSplits),
    'no wording repeated across families': repeats.length === 0,
    'every turn names its origin': allTurns.every(turn => Boolean(turn.origin?.how)),
    'every kept turn has a settled label with a rule': allTurns.every(
      turn => turn.label.rule in RULES && turn.label.rVersion === R_VERSION,
    ),
    ...(labelReport
      ? {
          [`label agreement (Fleiss kappa, tag) >= ${LINES.kappaTag}`]:
            labelReport.kappa.tag >= LINES.kappaTag,
        }
      : {}),
    ...(auditReport
      ? {
          '10% per-language naturalness audit recorded': LANGS.every(
            lang =>
              (auditReport.byLanguage?.[lang]?.auditedTurns ?? 0) >= 10 &&
              auditReport.byLanguage[lang].rejectedTurns === 0,
          ),
        }
      : {}),
  }
  const report = {
    rVersion: R_VERSION,
    draftScripts: drafts.length,
    keptScripts: paired.length,
    dropped,
    repeats,
    coverage,
    naturalness: {
      judges: JUDGES,
      mean: Number(naturalMean.toFixed(3)),
      byLanguage: naturalByLanguage,
      audit: auditReport
        ? {
            seed: auditReport.seed,
            totalAuditedTurns: auditReport.totalAuditedTurns,
            byLanguageCounts: Object.fromEntries(
              LANGS.map(l => [l, auditReport.byLanguage[l]?.auditedTurns ?? 0]),
            ),
          }
        : null,
    },
    rulesWithAMinimalPair: [...twinRules].sort(),
    labels: labelReport,
    holds,
  }
  paired.sort((a, b) => (a.id < b.id ? -1 : 1))
  writeFileSync(values.out, paired.map(script => JSON.stringify(script)).join('\n') + '\n')
  writeFileSync(values.report, JSON.stringify(report, null, 1) + '\n')
  console.log(
    `${paired.length} of ${drafts.length} scripts kept; ${dropped.length} dropped; ${repeats.length} repeats`,
  )
  for (const [name, ok] of Object.entries(holds))
    console.log(`${ok ? 'holds' : 'DOES NOT HOLD'}: ${name}`)
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
