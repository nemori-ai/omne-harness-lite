// node rig/run.ts prove --tasks <directory> --out <directory> [--only <id>]... [--parallel 2]
//   each task proves in a guest of its own that what is right passes and what is wrong does not; no model, no money
// node rig/run.ts run   ... --model <route> [--effort high] [--script <file>] [--limit <usd> --most <usd> --ledger <file>]
//   each task is done by omne in a guest of its own. With a script no model is asked and nothing is spent
//   --hands own | <file with { name, command }>   by an agent that has only these hands, for a comparison of hands
// COMPUTER_BENCH_TART, COMPUTER_BENCH_MAC27 and COMPUTER_BENCH_OMNI15 name tart and the bases.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { isDisturbed } from '../src/seen.ts'
import { Guest } from './guest.ts'
import { startMeter, type Meter } from './meter.ts'
import { does, proves, type Hands } from './one.ts'
import { BASES, beside as inLines, key, readJson, tasksIn } from './shared.ts'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    tasks: { type: 'string' },
    out: { type: 'string' },
    only: { type: 'string', multiple: true },
    parallel: { type: 'string', default: '1' },
    model: { type: 'string', default: 'anthropic/claude-haiku-5.5' },
    effort: { type: 'string' },
    script: { type: 'string' },
    hands: { type: 'string' },
    limit: { type: 'string', default: '0' },
    most: { type: 'string', default: '0.5' },
    ledger: { type: 'string' },
  },
})
const [verb] = positionals
if (
  (verb !== 'prove' && verb !== 'run') ||
  values.tasks === undefined ||
  values.out === undefined
) {
  console.error(
    'usage: node rig/run.ts prove|run --tasks <directory> --out <directory>; see the head of this file',
  )
  process.exit(2)
}
const [TASKS, OUT] = [resolve(values.tasks), resolve(values.out)]
mkdirSync(OUT, { recursive: true })
const all = tasksIn(TASKS).filter(
  ({ task }) => values.only === undefined || values.only.includes(task.id),
)
if (all.length === 0) throw new Error('no such task')

const said = (file: string | undefined): unknown =>
  file === undefined ? undefined : readJson(file)
const script = said(values.script)
const hands = values.hands === 'own' ? 'own' : (said(values.hands) as Hands | undefined)
const model = {
  model: values.model,
  ...(values.effort && { effort: values.effort }),
  ...(script !== undefined && { script }),
  ...(hands !== undefined && { hands }),
}

/** One for all of them: the limit holds for the whole, however many are done beside each other. */
let shared: Promise<Meter> | undefined
const meterAt = (host: string): Promise<Meter> =>
  (shared ??= startMeter({
    limit: Number(values.limit),
    most: Number(values.most),
    ledger: values.ledger ?? join(OUT, 'ledger.jsonl'),
    host,
    ...(script === undefined && { key: key() }),
  }))

async function one({ task, beside }: (typeof all)[number]): Promise<string> {
  if ('lacks' in task) return `cannot be run: ${task.lacks}`
  const from = performance.now()
  const guest = await Guest.from(BASES[task.base], `t-${task.id}-${String(process.pid)}`)
  const took = () => `${String(Math.round((performance.now() - from) / 1_000))}s`
  try {
    if (verb === 'prove') {
      const proved = await proves(guest, task, beside)
      writeFileSync(join(OUT, `${task.id}.proof.json`), JSON.stringify(proved, null, 1))
      return proved.defects.length === 0
        ? `sound ${took()}`
        : `NOT SOUND ${took()}\n  ${proved.defects.join('\n  ')}`
    }
    const meter = await meterAt(await guest.host())
    const { verdict, cause, stopped, seconds, fault, seen } = await does(
      guest,
      task,
      beside,
      model,
      meter,
      join(OUT, task.id),
    )
    const word =
      fault !== undefined
        ? `FAULT ${fault.split('\n')[0]!}`
        : verdict.compliant
          ? 'done'
          : `not done ${JSON.stringify({ unmet: verdict.unmet, damaged: verdict.damaged, cause })}`
    const touched = isDisturbed(seen) ? ' DISTURBED' : ''
    return `${word}${touched} ${stopped ?? ''} ${String(seconds)}s, ${took()} in all, $${meter.spent().toFixed(4)} so far`
  } finally {
    guest.ends()
  }
}

await inLines(Number(values.parallel), all, async next => {
  const came = await one(next).catch(failure => `BROKE ${String(failure).slice(0, 1_500)}`)
  if (/^(?:NOT SOUND|BROKE|FAULT)/u.test(came)) process.exitCode = 1
  console.log(`${next.task.id}\t${came}`)
})
await (await shared)?.ends()
