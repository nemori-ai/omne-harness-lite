#!/usr/bin/env node
// Labels every caller turn of the draft scripts. Three models of different families each read the world, the call
// so far and the turn, and name one rule of the rubric; none of them sees the label the composer intended or the
// other votes. Then:
//   node label.mjs vote   --scripts <draft.jsonl> --out <votes.jsonl>            (asks the models; cached)
//   node label.mjs settle --scripts <draft.jsonl> --votes <votes.jsonl> --decisions <decisions.jsonl>
//                         --out <labels.jsonl> --report <report.json> [--worksheet <open.md>]
// `settle` takes a unanimous vote as the label, takes a recorded decision where there is one, and lists every other
// turn in the worksheet for the adjudicator. It also reports Fleiss' kappa of the three voters.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { R_VERSION, RULE_TAG, RULES_TEXT, WORLD_TEXT } from './rubric-prompt.mjs'

export const LABELERS = ['anthropic/claude-opus-5.5', 'openai/gpt-6.2-sol', 'google/gemini-4-neon']
const sha = text => createHash('sha256').update(text).digest('hex')
const readLines = file =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line))
    : []

const SYSTEM =
  world => `You label one caller turn of a phone call between a person and their voice assistant.
${WORLD_TEXT[world]}

${RULES_TEXT}

You get the state of the call and the caller's latest turn (in any language). Reply with JSON only:
{"rule": "<R-xx>", "reason": "<one short sentence in English>"}`

/** What a labeller is shown for one turn: the facts of the call so far, never the intended label. */
export function caseOf(script, index) {
  const before = script.turns.slice(0, index).map(turn => ({
    caller: turn.text,
    then:
      turn.worker === null
        ? 'the assistant replied itself'
        : turn.worker.busy
          ? 'the assistant handed this over; the backend worker is STILL working on it'
          : `the assistant handed this over; the backend worker reported back and the assistant said: "${turn.worker.result}"`,
  }))
  return {
    windowShared:
      script.world.k === 'screen'
        ? script.world.shared.length > 0
          ? `yes: "${script.world.shared[0]}"`
          : 'no window is being shared right now'
        : 'not applicable',
    callSoFar: before,
    callerSaysNow: script.turns[index].text,
  }
}

async function vote(model, system, user, cacheDir) {
  const body = {
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  }
  const file = join(cacheDir, `${sha(JSON.stringify(body))}.json`)
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      })
      if (res.ok) {
        const text = (await res.json()).choices?.[0]?.message?.content ?? ''
        const parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
        if (parsed.rule in RULE_TAG) {
          writeFileSync(file, JSON.stringify(parsed))
          return parsed
        }
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1)))
  }
  return null
}

/** Fleiss' kappa for items each rated by the same number of raters. */
export function fleiss(items) {
  const categories = [...new Set(items.flat())]
  const n = items[0]?.length ?? 0
  if (items.length === 0 || n < 2) return null
  const share = Object.fromEntries(categories.map(c => [c, 0]))
  let agree = 0
  for (const ratings of items) {
    let sum = 0
    for (const c of categories) {
      const k = ratings.filter(r => r === c).length
      share[c] += k
      sum += k * k
    }
    agree += (sum - n) / (n * (n - 1))
  }
  const observed = agree / items.length
  const expected = categories.reduce((total, c) => total + (share[c] / (items.length * n)) ** 2, 0)
  return expected === 1 ? 1 : (observed - expected) / (1 - expected)
}

async function runVote(values) {
  if (!process.env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is missing')
  const cacheDir = values.cache ?? join(dirname(values.out), 'label-cache')
  mkdirSync(cacheDir, { recursive: true })
  const scripts = readLines(values.scripts)
  const cases = scripts.flatMap(script =>
    script.turns.map((turn, index) => ({ script, index, turn })),
  )
  const rows = new Array(cases.length)
  let next = 0
  let done = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const at = next++
        if (at >= cases.length) return
        const { script, index, turn } = cases[at]
        const user = JSON.stringify(caseOf(script, index))
        const votes = await Promise.all(
          LABELERS.map(model => vote(model, SYSTEM(script.world.k), user, cacheDir)),
        )
        rows[at] = {
          turn: turn.id,
          script: script.id,
          rVersion: R_VERSION,
          votes: votes.map((v, i) => ({
            model: LABELERS[i],
            rule: v?.rule ?? null,
            reason: v?.reason ?? null,
          })),
        }
        done += 1
        if (done % 100 === 0) console.log(`voted ${done}/${cases.length} turns`)
      }
    }),
  )
  writeFileSync(values.out, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  console.log(
    `${rows.length} turns voted; ${rows.filter(row => row.votes.some(v => v.rule === null)).length} with a missing vote`,
  )
}

function runSettle(values) {
  const scripts = new Map(readLines(values.scripts).map(script => [script.id, script]))
  const votes = readLines(values.votes)
  const decisions = new Map(readLines(values.decisions).map(d => [d.turn, d]))
  const labels = []
  const open = []
  const counts = { unanimous: 0, unanimousAgainstIntent: 0, decided: 0, open: 0 }
  for (const row of votes) {
    const script = scripts.get(row.script)
    const index = script.turns.findIndex(turn => turn.id === row.turn)
    const intended = script.turns[index].intended
    const rules = row.votes.map(v => v.rule)
    const tags = rules.map(rule => RULE_TAG[rule] ?? null)
    const sameRule = rules.every(rule => rule !== null && rule === rules[0])
    const decision = decisions.get(row.turn)
    let label = null
    if (decision) {
      label = {
        tag: RULE_TAG[decision.rule],
        rule: decision.rule,
        by: 'adjudicated',
        why: decision.why,
      }
      counts.decided += 1
    } else if (sameRule) {
      label = { tag: tags[0], rule: rules[0], by: 'unanimous' }
      counts.unanimous += 1
      if (rules[0] !== intended.rule) counts.unanimousAgainstIntent += 1
    } else {
      counts.open += 1
      open.push({ row, script, index, intended })
    }
    labels.push({
      turn: row.turn,
      script: row.script,
      rVersion: row.rVersion,
      intended: intended.rule,
      votes: rules,
      label,
    })
  }
  const voted = votes.filter(row => row.votes.every(v => v.rule !== null))
  const report = {
    rVersion: R_VERSION,
    labelers: LABELERS,
    turns: votes.length,
    ...counts,
    kappa: {
      rule: fleiss(voted.map(row => row.votes.map(v => v.rule))),
      tag: fleiss(voted.map(row => row.votes.map(v => RULE_TAG[v.rule]))),
    },
    agreeWithIntent: {
      rule: labels.filter(l => l.label && l.label.rule === l.intended).length,
      tag: labels.filter(l => l.label && l.label.tag === RULE_TAG[l.intended]).length,
      labelled: labels.filter(l => l.label).length,
    },
  }
  writeFileSync(values.out, labels.map(label => JSON.stringify(label)).join('\n') + '\n')
  writeFileSync(values.report, JSON.stringify(report, null, 1) + '\n')
  if (values.worksheet) {
    const lines = ['# Turns waiting for the adjudicator', '']
    for (const { row, script, index, intended } of open) {
      const shown = caseOf(script, index)
      lines.push(
        `## ${row.turn}`,
        `- world: ${script.world.k}; window shared: ${shown.windowShared}; intended ${intended.rule}`,
      )
      for (const [i, past] of shown.callSoFar.entries())
        lines.push(`- turn ${i + 1}: "${past.caller}" → ${past.then}`)
      lines.push(`- **now**: "${shown.callerSaysNow}"`)
      for (const v of row.votes) lines.push(`  - ${v.model.split('/')[1]}: ${v.rule} — ${v.reason}`)
      lines.push('')
    }
    writeFileSync(values.worksheet, lines.join('\n'))
  }
  console.log(JSON.stringify(report))
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      scripts: { type: 'string' },
      out: { type: 'string' },
      votes: { type: 'string' },
      decisions: { type: 'string' },
      report: { type: 'string' },
      worksheet: { type: 'string' },
      cache: { type: 'string' },
      jobs: { type: 'string', default: '8' },
    },
  })
  if (positionals[0] === 'vote') await runVote(values)
  else if (positionals[0] === 'settle') runSettle(values)
  else throw new Error('usage: label.mjs vote|settle …')
}
