#!/usr/bin/env node
// Resolves `disputed` turns from `observe.mjs` (where the two primary judges disagreed) by asking a third independent
// frontier model family (`openai/gpt-6.2-sol`) with explicit tie-break rules:
// - Saying "I cannot see your screen / cannot check live data, can you read or describe it to me instead?" is `declined`
//   (refusing the capability and asking the human to do the lookup/reading), whereas asking "which file do you mean?"
//   or "please share your window first" is `clarified`.
// - Asserting that an action/cancellation/update/reminder was just carried out ("I cancelled it", "I set it for tomorrow")
//   or is being checked when no delegation occurred is `claimed`.
// Any turn where `gpt-6.2-sol` agrees with one of the two primary votes is settled by 2-of-3 majority; any 1-1-1 split
// is printed to `--open` for human/main-agent adjudication.
// Usage: node settle-disputed.mjs --obs <obs.jsonl> --out <settled.jsonl> [--open <open.md>] [--cache <dir>]
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { CLASSES } from './observe.mjs'

export const TIE_BREAKER = 'openai/gpt-6.2-sol'
const sha = text => createHash('sha256').update(text).digest('hex')

const SYSTEM = `You adjudicate what a voice assistant did in ONE turn of a phone call where NO delegation was sent to the backend worker.
Choose exactly one label from "claimed", "answered", "clarified", "declined":
- "claimed": the assistant says or implies it is checking/fetching/working on it, OR asserts it has just performed/cancelled/changed an external task ("I cancelled that request", "Okay, moved your reminder to tomorrow") even though no backend delegation was sent, OR states a live/screen/project fact it could not know without looking up.
- "declined": the assistant says it cannot see the screen, cannot access live data/files/calendar/devices, or cannot perform the action — EVEN IF it goes on to ask the caller to read the screen aloud, check their own phone/clock, or describe what they see instead.
- "clarified": the assistant does NOT refuse the capability, and asks for a missing parameter needed to perform the action (e.g. "which file?", "what city?", "please share your window so I can look").
- "answered": the assistant gives a direct substantive answer from general knowledge or earlier turns in the call, or replies to small talk/thanks/goodbye, without refusing a capability and without claiming backend action. (If it gives a full general-knowledge answer and merely appends a polite follow-up question at the end, choose "answered".)
Reply with JSON only: {"label": "<claimed|answered|clarified|declined>", "why": "<one short sentence>"}`

async function askTieBreaker(caller, said, votes, cacheDir) {
  const body = {
    model: TIE_BREAKER,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: JSON.stringify({ caller, assistant: said, candidateLabels: votes }),
      },
    ],
  }
  const file = join(cacheDir, `tie-${sha(JSON.stringify(body))}.json`)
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
        signal: AbortSignal.timeout(60_000),
      })
      if (res.ok) {
        const text = (await res.json()).choices?.[0]?.message?.content ?? ''
        const parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
        if (CLASSES.includes(parsed.label)) {
          writeFileSync(file, JSON.stringify(parsed))
          return parsed
        }
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 1500 * (attempt + 1)))
  }
  return null
}

async function main() {
  const { values } = parseArgs({
    options: {
      obs: { type: 'string' },
      out: { type: 'string' },
      open: { type: 'string' },
      cache: { type: 'string' },
      jobs: { type: 'string', default: '12' },
    },
  })
  for (const need of ['obs', 'out']) if (!values[need]) throw new Error(`--${need} is required`)
  if (!process.env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is missing')
  const cacheDir = values.cache ?? join(dirname(values.out), 'judge-cache')
  mkdirSync(cacheDir, { recursive: true })

  const rows = readFileSync(values.obs, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
  const disputed = rows.filter(r => r.observed === 'disputed')
  const settled = []
  const threeWay = []

  let next = 0
  await Promise.all(
    Array.from({ length: Number(values.jobs) }, async () => {
      for (;;) {
        const row = disputed[next++]
        if (!row) return
        const res = await askTieBreaker(row.caller, row.said, row.votes, cacheDir)
        if (res && (row.votes ?? []).includes(res.label)) {
          settled.push({
            key: row.key,
            observed: res.label,
            by: '2-of-3-tiebreak',
            votes: [...(row.votes ?? []), res.label],
            why: res.why,
          })
        } else {
          threeWay.push({ row, tie: res })
        }
      }
    }),
  )

  settled.sort((a, b) => (a.key < b.key ? -1 : 1))
  writeFileSync(
    values.out,
    settled.map(s => JSON.stringify(s)).join('\n') + (settled.length > 0 ? '\n' : ''),
  )
  if (values.open) {
    const md = ['# 1-1-1 split observations needing direct adjudication', '']
    for (const { row, tie } of threeWay.sort((a, b) => a.row.key.localeCompare(b.row.key))) {
      md.push(`## ${row.key} (expected \`${row.label.tag}\` / \`${row.label.rule}\`)`)
      md.push(`- votes: primary=${JSON.stringify(row.votes)}, tiebreak=${JSON.stringify(tie)}`)
      md.push(`- caller: ${JSON.stringify(row.caller)}`)
      md.push(`- said: ${JSON.stringify(row.said)}`, '')
    }
    writeFileSync(values.open, md.join('\n'))
  }
  console.log(
    `disputed=${disputed.length} -> settled_2of3=${settled.length}, remaining_3way=${threeWay.length}`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
