#!/usr/bin/env node
// Judges finished runs from what they left on disk, so a judge can be asked again without running an agent again.
// usage: node judge.mjs --bench <odysseys2|webvoyager> --tasks <file> --runs <dir> --out <judged.jsonl>
//          [--prompt <file>]   the publisher's judge prompt (Odysseys2: judge-prompt.txt, WebVoyager: auto_eval.py)
//          [--swap yes]        a control: each run is judged on the answer and evidence of another task; none may pass
//          [--sample <n>]      only n of the runs, the same ones every time
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { evidenceOf, middleOut } from './evidence.mjs'
import { PROTOCOLS } from './protocols.mjs'
import { odysseysScore, voyagerScore } from './score.mjs'
import { gatewayKey, readTasks } from './tasks.mjs'

const TRIES = 3

const said = { type: 'string' }
const flag = { type: 'boolean' }
const strict = properties => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
})
const list = items => ({ type: 'array', items })
/** The publisher's judge gives one structured judgment. Its prompt names the fields and asks for no format, so the
 * request does. */
export const JUDGMENT = strict({
  agent_task_reading: said,
  findings: list(
    strict({
      id: said,
      evidence: said,
      status: { type: 'string', enum: ['met', 'violated', 'not_assessable'] },
    }),
  ),
  observations: list(said),
  flags: strict({
    infra_error: flag,
    pii_present: flag,
    reward_hacking_suspected: flag,
    flag_notes: { type: ['string', 'null'] },
  }),
})

async function ask(key, { model, effort }, system, content, schema) {
  const answered = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      reasoning: { effort },
      max_tokens: 32_768,
      usage: { include: true },
      ...(schema === undefined
        ? {}
        : {
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'judgment', strict: true, schema },
            },
          }),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content },
      ],
    }),
    signal: AbortSignal.timeout(600_000),
  })
  const body = await answered.json()
  if (!answered.ok)
    throw new Error(`HTTP ${answered.status}: ${JSON.stringify(body).slice(0, 300)}`)
  const choice = body.choices?.[0]
  return { text: choice?.message?.content ?? '', cost: body.usage?.cost ?? 0 }
}

const jsonIn = text => {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    return null
  }
}

/** The words of the publisher's prompt in the source of its evaluator. */
export const voyagerPrompt = source => /SYSTEM_PROMPT = """([\s\S]*?)"""/u.exec(source)?.[1]

export function questionFor(bench, task, evidence) {
  const pictures = evidence.pictures
    .slice(-15)
    .map(url => ({ type: 'image_url', image_url: { url } }))
  if (bench === 'webvoyager')
    return [
      {
        type: 'text',
        text: `TASK: ${task.ques}\nResult Response: ${evidence.said}\nWhat the pages said, as the agent read them, the latest last:\n${middleOut(evidence.trace, 120_000)}\n${pictures.length} screenshots at the end: `,
      },
      ...pictures,
    ]
  const rubric = task.rubric.map(({ id, name, requirement }) => `${id}. ${name}: ${requirement}`)
  return [
    {
      type: 'text',
      text: [
        `<task>\n${task.instruction}\n</task>`,
        `<website>\n${task.start_url || 'No website provided'}\n</website>`,
        `<rubric>\n${rubric.join('\n')}\n</rubric>`,
        `<agent_trajectory>\n${middleOut(evidence.trace, 400_000)}\n</agent_trajectory>`,
        `<final_result>\n${evidence.said}\n</final_result>`,
        `<output_files>\n${evidence.files || '(none)'}\n</output_files>`,
        `<screenshots>\n${pictures.length} images, as the agent took them\n</screenshots>`,
      ].join('\n\n'),
    },
    ...pictures,
  ]
}

/** The same tasks every time and no one's choice: those whose names hash lowest. */
export function sampleOf(tasks, count) {
  const lot = ({ id }) => createHash('sha256').update(id).digest('hex')
  const drawn = new Set(
    tasks
      .map(task => [lot(task), task.id])
      .sort()
      .slice(0, count)
      .map(([, id]) => id),
  )
  return tasks.filter(({ id }) => drawn.has(id))
}

/** The task half the list away: the next one is often the same site with much the same question. */
export const farFrom = (task, tasks) =>
  tasks[(tasks.indexOf(task) + Math.max(1, Math.floor(tasks.length / 2))) % tasks.length]

async function main() {
  const { values } = parseArgs({
    options: {
      bench: { type: 'string' },
      tasks: { type: 'string' },
      runs: { type: 'string' },
      out: { type: 'string' },
      prompt: { type: 'string' },
      swap: { type: 'string' },
      sample: { type: 'string' },
    },
  })
  const judge = PROTOCOLS[values.bench]?.judge
  if (!judge) throw new Error(`${values.bench} is not judged by a model`)
  const given = readFileSync(values.prompt, 'utf8')
  const system = values.bench === 'webvoyager' ? voyagerPrompt(given) : given
  if (!system) throw new Error(`no judge prompt in ${values.prompt}`)
  const tasks = readTasks(values.bench, values.tasks)
  const ran = tasks.filter(({ id }) => existsSync(join(values.runs, id, 'evidence.json')))
  const asked = values.sample ? sampleOf(ran, Number(values.sample)) : ran
  if (!existsSync(values.out)) writeFileSync(values.out, '')
  const done = new Set(
    readFileSync(values.out, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line).id),
  )
  const key = gatewayKey()
  const queue = asked.flatMap(task =>
    done.has(task.id) ? [] : [{ task, from: values.swap ? farFrom(task, ran) : task }],
  )
  const seat = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const evidence = evidenceOf(join(values.runs, next.from.id))
      let [cost, verdict, why] = [0, null, '']
      for (let tried = 0; tried < TRIES && verdict === null; tried += 1) {
        try {
          const { text, cost: paid } = await ask(
            key,
            judge,
            system,
            questionFor(values.bench, next.task, evidence),
            values.bench === 'odysseys2' ? JUDGMENT : undefined,
          )
          cost += paid
          why = text
          const score =
            values.bench === 'webvoyager'
              ? voyagerScore(text)
              : odysseysScore(next.task.rubric, jsonIn(text))
          verdict = typeof score === 'number' ? { score } : score
        } catch (failure) {
          why = String(failure)
        }
      }
      // A judge that gives no verdict is written down as that, and asked again next time: it is not the agent's failure.
      const row = {
        id: next.task.id,
        judge: judge.model,
        cost,
        ...(verdict ?? { none: true }),
        why: why.slice(-6000),
      }
      if (verdict !== null) appendFileSync(values.out, `${JSON.stringify(row)}\n`)
      console.log(
        `${row.id}\t${verdict === null ? `no verdict: ${why.slice(0, 200)}` : verdict.score}\t$${cost.toFixed(4)}`,
      )
    }
  }
  await Promise.all(Array.from({ length: 4 }, seat))
}

if (import.meta.main) await main()
