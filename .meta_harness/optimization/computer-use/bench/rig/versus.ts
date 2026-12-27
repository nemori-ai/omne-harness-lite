// node rig/versus.ts --tasks <directory> --theirs <file with { name, command }> --out <directory> --model <route>
//   [--effort high] [--passes 1] [--parallel 2] [--only <id>]... [--limit <usd> --each <usd> --most <usd>]
// Every task is done twice, each time in a guest of its own: once with the hands of omne and once with the others. What
// is there already is not done again, so that a series that broke off goes on where it was. Held-out tasks are not named.
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isDisturbed, isInterrupted } from '../src/seen.ts'
import { SIDES, type Side } from '../src/versus.ts'
import type { Task } from '../src/task.ts'
import { Guest } from './guest.ts'
import { startMeter, type Meter } from './meter.ts'
import { does, type Hands } from './one.ts'
import { BASES, beside, key, readJson, tasksIn } from './shared.ts'

const TRIES = 3
const { values } = parseArgs({
  options: {
    tasks: { type: 'string' },
    theirs: { type: 'string' },
    out: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string', default: 'high' },
    passes: { type: 'string', default: '1' },
    parallel: { type: 'string', default: '2' },
    only: { type: 'string', multiple: true },
    limit: { type: 'string', default: '0' },
    each: { type: 'string', default: '1.5' },
    most: { type: 'string', default: '0.3' },
  },
})
const { tasks, theirs, out, model, effort, only } = values
if (!tasks || !theirs || !out || !model) {
  console.error('usage: see the head of this file')
  process.exit(2)
}
const OUT = resolve(out)
const HANDS: Readonly<Record<Side, Hands>> = { ours: 'own', theirs: readJson(theirs) as Hands }
mkdirSync(OUT, { recursive: true })

let shared: Promise<Meter> | undefined
const meterAt = (host: string): Promise<Meter> =>
  (shared ??= startMeter({
    limit: Number(values.limit),
    each: Number(values.each),
    most: Number(values.most),
    ledger: join(OUT, 'ledger.jsonl'),
    host,
    key: key(),
  }))

type One = Readonly<{ task: Task; from: string; pass: number; index: number; isHeld: boolean }>
type Came = Readonly<{ isBroken: boolean; words: string }>

/** A rig that broke says nothing of the hands; what the hands or the agent broke does. */
async function runs(side: Side, one: One, place: string, attempt: number): Promise<Came> {
  const run = `${String(one.pass)}/${one.task.id}/${side}/${String(attempt)}`
  const guest = await Guest.from(
    BASES[one.task.base],
    `v-${side}-${one.task.id}-${String(process.pid)}`,
  )
  try {
    const meter = await meterAt(await guest.host())
    const agent = { model: model!, effort, hands: HANDS[side] }
    const came = await does(guest, one.task, one.from, agent, meter, place, run)
    const quiet = isInterrupted(came.seen)
      ? 'INTERRUPTED'
      : isDisturbed(came.seen)
        ? 'seen'
        : 'quiet'
    const word = came.fault ?? (came.verdict.compliant ? 'done' : 'not done')
    return {
      isBroken:
        (came.fault !== undefined && came.faultOf !== 'hands') ||
        (came.stopped === 'failed' && meter.wasRefused(run)),
      words: `${word.split('\n')[0]!} ${quiet} ${came.stopped ?? ''} ${String(came.seconds)}s`,
    }
  } finally {
    guest.ends()
  }
}

const placeOf = ({ pass, task }: One): string => join(OUT, String(pass), task.id)

async function pair(one: One): Promise<string> {
  const place = placeOf(one)
  if (existsSync(join(place, 'came.json'))) return 'there already'
  const order = (one.index + one.pass) % 2 === 0 ? SIDES : SIDES.toReversed()
  let why = ''
  for (let attempt = 1; attempt <= TRIES; attempt += 1) {
    if (existsSync(place)) renameSync(place, `${place}.broken-${String(Date.now())}`)
    const words: string[] = []
    let isBroken = false
    for (const side of order) {
      const came = await runs(side, one, join(place, side), attempt).catch(failure => ({
        isBroken: true,
        words: String(failure).slice(0, 600),
      }))
      words.push(`${side}: ${came.words}`)
      isBroken ||= came.isBroken
      if (isBroken) break
    }
    why = words.join(' | ')
    if (isBroken) continue
    writeFileSync(join(place, 'came.json'), JSON.stringify({ attempt, order }))
    return why
  }
  mkdirSync(place, { recursive: true })
  writeFileSync(join(place, 'came.json'), JSON.stringify({ attempt: TRIES, order, dropped: why }))
  return `DROPPED ${why}`
}

const able = tasksIn(tasks).flatMap(({ task, beside: from }) =>
  'lacks' in task || (only !== undefined && !only.includes(task.id)) ? [] : [{ task, from }],
)
if (able.length === 0) throw new Error('no such task')
const all: readonly One[] = Array.from({ length: Number(values.passes) }, (_, pass) =>
  able.map(({ task, from }, index) => ({
    task,
    from,
    pass,
    index,
    isHeld: from.split('/').includes('heldout'),
  })),
).flat()
let held = 0
await beside(Number(values.parallel), all, async one => {
  // Nothing is begun that could not be ended with what is left.
  const spent = (await shared)?.spent() ?? 0
  if (spent + 2 * Number(values.each) > Number(values.limit))
    return console.log(`not begun, $${spent.toFixed(2)} is spent`)
  const said = await pair(one)
  const what = one.isHeld ? `held out #${String((held += 1))}` : `${one.task.id}\t${said}`
  console.log(`${String(one.pass)}\t${what}\t$${((await shared)?.spent() ?? 0).toFixed(3)} so far`)
})
await (await shared)?.ends()
