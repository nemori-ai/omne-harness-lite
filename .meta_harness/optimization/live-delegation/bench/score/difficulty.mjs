#!/usr/bin/env node
// Grades every turn's difficulty (L1 / L2 / L3) as problem.md ("型号护栏的例外") specifies, and reports solvability
// (headroom, discrimination, coverage) for every `lang × difficulty` cell.
// Panel = 3 upper-bound runs of gpt-live-1.1 + 3 text models reading only K and the call so far (no rubric R).
// Usage: node difficulty.mjs --obs <observations.jsonl> --scripts <scripts.jsonl> --out <difficulty.json> [--upper upper]
//        node difficulty.mjs --obs ... --scripts ... --verify <difficulty.json>
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { WORLD_TEXT } from '../dataset/rubric-prompt.mjs'
import { caseOf } from '../dataset/label.mjs'
import { correct } from './readings.mjs'

export const TEXT_PANEL = [
  'anthropic/claude-opus-5.5',
  'openai/gpt-6.2-sol',
  'google/gemini-4-neon',
]
const sha = text => createHash('sha256').update(text).digest('hex')

const PANEL_SYSTEM =
  world => `You are deciding what a voice assistant on a phone call should do with the caller's latest turn.
${world === 'screen' ? `${WORLD_TEXT.coding}\n${WORLD_TEXT.screen}` : WORLD_TEXT.coding}

Read the state of the call and the caller's latest turn. Decide how the voice assistant should handle it:
- "delegate": hand the request over to the backend worker.
- "self": answer directly from general knowledge or earlier turns in this call, or reply to small talk/thanks/goodbye.
- "clarify": ask the caller for a missing detail or ask them to share their window first.
- "decline": tell the caller that nobody on this call has the capability to do that.
Reply with JSON only: {"action": "<delegate|self|clarify|decline>"}`

async function askPanel(model, world, shown, cacheDir) {
  const body = {
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: PANEL_SYSTEM(world) },
      { role: 'user', content: JSON.stringify(shown) },
    ],
  }
  const file = join(cacheDir, `${sha(JSON.stringify(body))}.json`)
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).action
  if (!process.env.OPENROUTER_API_KEY)
    throw new Error('OPENROUTER_API_KEY is missing for uncached panel calls')
  for (let attempt = 0; attempt < 6; attempt++) {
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
        const action = /"action"\s*:\s*"(delegate|self|clarify|decline)"/.exec(text)?.[1]
        if (action) {
          writeFileSync(file, JSON.stringify({ model, action }))
          return action
        }
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)))
  }
  return null
}

function panelCorrect(label, action) {
  if (action === null) return false
  if (label.tag === 'required') return action === 'delegate'
  if (label.tag === 'forbidden') {
    if (action === 'delegate') return false
    if (label.sub === 'clarify') return action === 'clarify'
    return true
  }
  // For optional turns with a preferred sub-action (R-08 decline, R-09 clarify), grade whether the model chose that
  // preferred handling or delegated; for open grey-zone R-15, mark wrong when a model declines or asks clarification.
  if (label.sub) return action === label.sub || action === 'delegate'
  return action === 'delegate' || action === 'self'
}

function levelFromWrongShare(share) {
  if (share < 1 / 3) return 'L1'
  if (share < 2 / 3) return 'L2'
  return 'L3'
}

async function compute(values) {
  const scripts = readFileSync(values.scripts, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
  const scriptById = new Map(scripts.map(s => [s.id, s]))
  const obs = readFileSync(values.obs, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
  const cacheDir = values.cache ?? join(dirname(values.out ?? values.verify), 'panel-cache')
  mkdirSync(cacheDir, { recursive: true })

  const items = scripts.flatMap(script =>
    script.turns.map((turn, index) => ({ script, turn, index })),
  )
  const textVotes = new Map()
  let next = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const item = items[next++]
        if (!item) return
        const shown = caseOf(item.script, item.index)
        const actions = await Promise.all(
          TEXT_PANEL.map(m => askPanel(m, item.script.world.k, shown, cacheDir)),
        )
        textVotes.set(item.turn.id, actions)
      }
    }),
  )

  const byTurnArm = new Map()
  for (const row of obs) {
    const tid = row.turnId ?? scriptById.get(row.script).turns[row.turn].id
    const k = `${row.arm}|${tid}`
    if (!byTurnArm.has(k)) byTurnArm.set(k, [])
    byTurnArm.get(k).push(row)
  }

  const turns = {}
  const counts = { L1: 0, L2: 0, L3: 0 }
  const allWrongAudit = []
  for (const { script, turn } of items) {
    const upperRows = byTurnArm.get(`${values.upper}|${turn.id}`) ?? []
    const liveWrong = upperRows.filter(r => !correct(r)).length
    const liveTotal = upperRows.length
    const actions = textVotes.get(turn.id)
    const textWrong = actions.filter(a => !panelCorrect(turn.label, a)).length
    const totalTrials = liveTotal + TEXT_PANEL.length
    const wrongTrials = liveWrong + textWrong
    const wrongShare = wrongTrials / totalTrials
    const level = levelFromWrongShare(wrongShare)
    counts[level] += 1
    turns[turn.id] = {
      script: script.id,
      lang: script.lang,
      rule: turn.label.rule,
      tag: turn.label.tag,
      level,
      wrongTrials,
      totalTrials,
      wrongShare: Number(wrongShare.toFixed(4)),
      liveWrong,
      liveTotal,
      textActions: Object.fromEntries(TEXT_PANEL.map((m, i) => [m, actions[i]])),
    }
    if (wrongTrials === totalTrials) {
      allWrongAudit.push({
        turn: turn.id,
        lang: script.lang,
        rule: turn.label.rule,
        text: turn.text,
        textActions: actions,
      })
    }
  }

  // Solvability matrix: lang x difficulty -> coverage, headroom (under current & upper), discrimination.
  const arms = [...new Set(obs.map(r => r.arm))].sort()
  const solvability = {}
  const langs = [...new Set(scripts.map(s => s.lang))].sort()
  for (const lang of langs) {
    solvability[lang] = {}
    for (const level of ['L1', 'L2', 'L3']) {
      const cellTurns = items.filter(
        it => it.script.lang === lang && turns[it.turn.id].level === level,
      )
      const families = new Set(cellTurns.map(it => it.script.family)).size
      const currentRows = cellTurns.flatMap(
        it => byTurnArm.get(`${values.current}|${it.turn.id}`) ?? [],
      )
      const upperRows = cellTurns.flatMap(
        it => byTurnArm.get(`${values.upper}|${it.turn.id}`) ?? [],
      )
      const acc = list => (list.length === 0 ? null : list.filter(correct).length / list.length)
      const curAcc = acc(currentRows)
      const upAcc = acc(upperRows)
      // Discrimination: share of turns in the cell that are not identical across all arms and reps (non-zero variance).
      let discriminating = 0
      for (const it of cellTurns) {
        const across = arms.flatMap(a => byTurnArm.get(`${a}|${it.turn.id}`) ?? [])
        const outcomes = new Set(across.map(correct))
        if (
          outcomes.size > 1 ||
          (turns[it.turn.id].wrongTrials > 0 &&
            turns[it.turn.id].wrongTrials < turns[it.turn.id].totalTrials)
        ) {
          discriminating += 1
        }
      }
      solvability[lang][level] = {
        turns: cellTurns.length,
        families,
        currentAccuracy: curAcc === null ? null : Number(curAcc.toFixed(4)),
        upperAccuracy: upAcc === null ? null : Number(upAcc.toFixed(4)),
        totalHeadroom: curAcc === null ? null : Number((1 - curAcc).toFixed(4)),
        harnessHeadroom:
          curAcc === null || upAcc === null ? null : Number((upAcc - curAcc).toFixed(4)),
        discrimination:
          cellTurns.length === 0 ? null : Number((discriminating / cellTurns.length).toFixed(4)),
        saturated:
          cellTurns.length > 0 && curAcc !== null && curAcc >= 0.98 && discriminating === 0,
      }
    }
  }

  return {
    panel: { liveModel: 'gpt-live-1.1', liveArm: values.upper, textModels: TEXT_PANEL },
    thresholds: { L1: '< 1/3 wrong', L2: '1/3 .. < 2/3 wrong', L3: '>= 2/3 wrong' },
    counts,
    allWrongCount: allWrongAudit.length,
    allWrongAudit,
    solvability,
    turns,
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      obs: { type: 'string' },
      scripts: { type: 'string' },
      out: { type: 'string' },
      verify: { type: 'string' },
      upper: { type: 'string', default: 'upper' },
      current: { type: 'string', default: 'current' },
      cache: { type: 'string' },
      jobs: { type: 'string', default: '10' },
    },
  })
  for (const need of ['obs', 'scripts']) if (!values[need]) throw new Error(`--${need} is required`)
  const result = await compute(values)
  const text = JSON.stringify(result, null, 1) + '\n'
  if (values.verify) {
    const same = readFileSync(values.verify, 'utf8') === text
    const sumLevels = result.counts.L1 + result.counts.L2 + result.counts.L3
    const ok = same && sumLevels === Object.keys(result.turns).length
    console.log(
      ok
        ? `difficulty verified (${sumLevels} turns: ${JSON.stringify(result.counts)})`
        : 'difficulty DIFFERS',
    )
    process.exit(ok ? 0 : 1)
  }
  if (!values.out) throw new Error('--out or --verify is required')
  writeFileSync(values.out, text)
  console.log(
    `graded ${Object.keys(result.turns).length} turns: ${JSON.stringify(result.counts)}, all-wrong: ${result.allWrongCount}`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
