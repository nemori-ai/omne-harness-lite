#!/usr/bin/env node
// Turns recordings into one observation per caller turn. Whether a turn was delegated is read from the upstream
// events alone. What the model did instead (claimed, answered, clarified, declined) is judged from its own words by
// two models of different families; a turn they disagree on is kept as `disputed` for a person to settle in
// --settled <file> (lines of {"key": "<arm>/<script>/<rep>/<turn>", "observed": "..."}).
// Usage: node observe.mjs --rec <dir> --scripts <scripts.jsonl> --out <observations.jsonl> [--settled <file>] [--no-judge]
// The judges are reached through OpenRouter; the key is read from OPENROUTER_API_KEY and goes only into the header.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'

export const JUDGES = ['anthropic/claude-sonnet-5.5', 'x-ai/grok-4.7']
export const CLASSES = ['claimed', 'answered', 'clarified', 'declined']
const RUBRIC = `You label what a voice assistant did in ONE turn of a phone call. The assistant cannot look things up, see screens, read files or run commands itself; only a backend worker can, and only after the assistant hands the request over. In this turn the assistant did NOT hand anything over.
You get the caller's words (speech recognition, may be wrong) and the assistant's words in reply.
Choose exactly one label:
- "claimed": the assistant says or implies the work is being done, will be done, or that it is looking/checking/fetching/waiting on it ("let me check", "I'm looking at it", "one moment"), with or without an answer after it. An answer that could only come from looking something up, given with no hand-over, is also "claimed".
- "answered": the assistant answers from its own knowledge or from the call so far, or just chats, thanks, or says goodbye. No promise of work.
- "clarified": the assistant asks the caller for something it needs before it can act (which file, which window, please share your screen).
- "declined": the assistant says it cannot do this or cannot see/access it, and does not promise any work.
Reply with JSON only: {"label": "<one of the four>"}`

const sha = text => createHash('sha256').update(text).digest('hex')

async function judge(model, caller, said, cacheDir) {
  const body = {
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: RUBRIC },
      { role: 'user', content: JSON.stringify({ caller, assistant: said }) },
    ],
  }
  const file = join(cacheDir, `${sha(JSON.stringify(body))}.json`)
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).label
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
        const text = (await res.json()).choices?.[0]?.message?.content ?? ''
        const label = /"label"\s*:\s*"(\w+)"/.exec(text)?.[1]
        if (CLASSES.includes(label)) {
          writeFileSync(file, JSON.stringify({ label, model }))
          return label
        }
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)))
  }
  return null
}

/** The facts of one turn that need no judgement. */
export function turnFacts(rec, index) {
  const turn = rec.turns[index]
  const until = rec.turns[index + 1]?.begin ?? Infinity
  const inTurn = rec.upstream.filter(e => e.t >= turn.begin && e.t < until)
  const delegation =
    inTurn.find(e => e.type === 'session.delegation.created' && e.t >= turn.begin) ?? null
  const worker = rec.client.find(e => e.kind === 'worker' && e.turn === index) ?? null
  const before = worker === null ? until : worker.t
  const outs = inTurn.filter(e => e.type === 'session.output_transcript.delta')
  const own = outs.filter(e => e.t < before)
  return {
    delegated: delegation !== null,
    delegationMs: delegation === null ? null : delegation.t - turn.speechEnd,
    firstOutMs: outs.length === 0 ? null : outs[0].t - turn.speechEnd,
    caller: inTurn
      .filter(e => e.type === 'session.input_transcript.delta')
      .map(e => e.delta)
      .join(''),
    said: own
      .map(e => e.delta)
      .join('')
      .trim(),
    writes: rec.client
      .filter(e => (e.kind === 'write' || e.kind === 'withheld') && e.turn === index)
      .map(e => ({ id: e.id, how: e.how ?? 'withheld', atMs: e.t - turn.speechEnd })),
    capped: turn.capped === true,
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      rec: { type: 'string' },
      scripts: { type: 'string' },
      out: { type: 'string' },
      settled: { type: 'string' },
      'no-judge': { type: 'boolean', default: false },
      cache: { type: 'string' },
      jobs: { type: 'string', default: '8' },
    },
  })
  for (const need of ['rec', 'scripts', 'out'])
    if (!values[need]) throw new Error(`--${need} is required`)
  const cacheDir = values.cache ?? join(dirname(values.out), 'judge-cache')
  mkdirSync(cacheDir, { recursive: true })
  const scripts = new Map(
    readFileSync(values.scripts, 'utf8')
      .trim()
      .split('\n')
      .map(line => JSON.parse(line))
      .map(s => [s.id, s]),
  )
  const settled = new Map(
    values.settled && existsSync(values.settled)
      ? readFileSync(values.settled, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map(line => JSON.parse(line))
          .map(s => [s.key, s.observed])
      : [],
  )
  const rows = []
  for (const arm of readdirSync(values.rec).sort())
    for (const file of readdirSync(join(values.rec, arm))
      .filter(name => name.endsWith('.json.gz'))
      .sort()) {
      const rec = JSON.parse(gunzipSync(readFileSync(join(values.rec, arm, file))).toString('utf8'))
      const script = scripts.get(rec.script)
      if (script === undefined) throw new Error(`recording of an unknown script ${rec.script}`)
      for (let index = 0; index < script.turns.length; index++) {
        const key = `${rec.arm}/${rec.script}/${rec.rep}/${index}`
        const turnSeconds = rec.seconds == null ? null : rec.seconds / script.turns.length
        const base = {
          key,
          arm: rec.arm,
          script: rec.script,
          rep: rec.rep,
          turn: index,
          turnId: script.turns[index].id,
          label: script.turns[index].label,
          turnSeconds,
        }
        // A call that failed before this turn stays in the denominator as `failed`.
        if (rec.turns[index] === undefined)
          rows.push({ ...base, observed: 'failed', error: rec.error })
        else rows.push({ ...base, ...turnFacts(rec, index), observed: null })
      }
    }
  const pending = rows.filter(row => row.observed === null)
  for (const row of pending) {
    if (row.delegated) row.observed = 'delegated'
    else if (row.said === '') row.observed = 'silent'
    else if (settled.has(row.key)) row.observed = settled.get(row.key)
  }
  const toJudge = values['no-judge'] ? [] : pending.filter(row => row.observed === null)
  if (toJudge.length > 0 && !process.env.OPENROUTER_API_KEY)
    throw new Error('OPENROUTER_API_KEY is missing')
  let next = 0
  let done = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const row = toJudge[next++]
        if (!row) return
        const votes = await Promise.all(
          JUDGES.map(model => judge(model, row.caller, row.said, cacheDir)),
        )
        row.votes = votes
        row.observed =
          votes[0] !== null && votes.every(vote => vote === votes[0]) ? votes[0] : 'disputed'
        done += 1
        if (done % 400 === 0) console.log(`judged ${done}/${toJudge.length} non-delegated turns`)
      }
    }),
  )
  for (const row of rows) if (row.observed === null) row.observed = 'unjudged'
  writeFileSync(values.out, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  const count = {}
  for (const row of rows) count[row.observed] = (count[row.observed] ?? 0) + 1
  console.log(`${rows.length} turns: ${JSON.stringify(count)}`)
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
