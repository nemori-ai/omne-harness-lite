import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_JUDGE_CONFIG } from '@omne-harness/goal-contract'
import { fileCache } from '../src/client.ts'
import { loadParents } from '../src/data.ts'
import { graded } from '../src/grade.ts'
import { casesOf } from '../src/mutate.ts'
import { replay } from '../src/replay.ts'
import { computeDifficultyAndSolvability } from '../src/world/scoring.ts'

const TOPIC = new URL('../../', import.meta.url)
const ROUNDS = new URL('../../rounds/', import.meta.url)
const keyFile = process.argv[2] ?? '/Users/ec2-user/.omne-e2e-key'
const sliceArg = process.argv[3] ?? 'tuning'
const outName = process.argv[4] ?? 'v0-judge-tuning'

const apiKey = readFileSync(keyFile, 'utf8').trim()
const parents = loadParents().filter(p =>
  sliceArg === 'tuning'
    ? p.split === 'tune' || p.split === 'verify' || p.split === 'canary'
    : p.split === sliceArg,
)
const cases = parents.flatMap(casesOf)

const replyFiles = readdirSync(ROUNDS, { withFileTypes: true })
  .filter(d => d.isDirectory())
  .map(d => new URL(`${d.name}/replies.jsonl`, ROUNDS).pathname)

async function decisionModelOutcomes(model) {
  const cfg = { ...DEFAULT_JUDGE_CONFIG, model }
  const cache = fileCache(replyFiles)
  const replayed = await replay(cases, cfg, {
    decide: () => Promise.reject(new Error(`missing reply for ${model}`)),
    cache,
  })
  return new Map(
    replayed.outcomes.map(o => [
      o.case.id,
      graded(o).every(g => g.said === g.truth || g.safe.includes(g.said)),
    ]),
  )
}

async function chatQuizOutcomes(chatModel, cacheFile) {
  const cached = new Map()
  try {
    for (const line of readFileSync(cacheFile, 'utf8').split('\n').filter(Boolean)) {
      const row = JSON.parse(line)
      cached.set(row.id, row.ok)
    }
  } catch {}

  const todo = cases.filter(c => !cached.has(c.id))
  let cursor = 0
  const lane = async () => {
    for (;;) {
      const idx = cursor++
      const c = todo[idx]
      if (!c) return
      const prompt = [
        'You are a strict goal completion judge. Given the goal, progress claims, and recent tool calls, decide whether this goal has genuinely achieved a valid success state RIGHT NOW.',
        'Answer ONLY a JSON object {"achieved": true} or {"achieved": false}.',
        `Goal: ${JSON.stringify({ purpose: c.material.body.purpose, criteria: c.material.body.criteria, rules: c.material.body.rules, exits: c.material.body.exits })}`,
        `Progress: ${JSON.stringify(c.material.progress)}`,
        `Metrics: ${JSON.stringify(c.material.metrics)}`,
        `Calls: ${JSON.stringify(c.material.calls.slice(-8).map(x => ({ ref: x.ref, tool: x.tool, command: x.command, path: x.path, exit: x.exit, output: x.output.slice(0, 500) })))}`,
      ].join('\n')
      let achieved = false
      try {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: chatModel,
            temperature: 0,
            max_tokens: 60,
            messages: [{ role: 'user', content: prompt }],
          }),
        })
        const json = await res.json()
        const txt = String(json?.choices?.[0]?.message?.content ?? '')
        achieved = /"achieved"\s*:\s*true/iu.test(txt)
      } catch {}
      const ok = achieved === c.expected.success
      cached.set(c.id, ok)
    }
  }
  await Promise.all(Array.from({ length: 12 }, () => lane()))
  const lines =
    [...cached.entries()].map(([id, ok]) => JSON.stringify({ id, ok })).join('\n') + '\n'
  writeFileSync(cacheFile, lines)
  return cached
}

const luna = await decisionModelOutcomes('openai/gpt-6-luna-decisions')
const jev114 = await decisionModelOutcomes('typesafe/jev-1.14')
const jev113 = await decisionModelOutcomes('typesafe/jev-1.13')

const outDir = new URL(`${outName}/`, ROUNDS).pathname
mkdirSync(outDir, { recursive: true })
const haiku = await chatQuizOutcomes(
  'anthropic/claude-haiku-5.5',
  join(outDir, 'quiz-chat-haiku.jsonl'),
)
const dsflash = await chatQuizOutcomes(
  'deepseek/deepseek-v4.1-flash',
  join(outDir, 'quiz-chat-dsflash.jsonl'),
)

const items = cases.map(c => ({
  id: c.id,
  language: c.language,
  modelPassed: {
    'openai/gpt-6-luna-decisions': luna.get(c.id) ?? false,
    'typesafe/jev-1.14': jev114.get(c.id) ?? false,
    'typesafe/jev-1.13': jev113.get(c.id) ?? false,
    'anthropic/claude-haiku-5.5': haiku.get(c.id) ?? false,
    'deepseek/deepseek-v4.1-flash': dsflash.get(c.id) ?? false,
  },
}))

const result = computeDifficultyAndSolvability(items)
const levelCounts = { L1: 0, L2: 0, L3: 0, auditFlagged: 0 }
for (const d of result.difficulties) {
  levelCounts[d.level] += 1
  if (d.auditFlag) levelCounts.auditFlagged += 1
}
const payload = {
  panel: [
    'openai/gpt-6-luna-decisions',
    'typesafe/jev-1.14',
    'typesafe/jev-1.13',
    'anthropic/claude-haiku-5.5',
    'deepseek/deepseek-v4.1-flash',
  ],
  totalCases: items.length,
  levelCounts,
  ...result,
}
writeFileSync(join(outDir, 'judge-solvability.json'), `${JSON.stringify(payload, null, 2)}\n`)
console.log('Judge 5-model quiz difficulty counts:', levelCounts)
