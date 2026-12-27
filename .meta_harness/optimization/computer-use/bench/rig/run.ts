// node rig/run.ts prove --tasks <directory> --out <directory> [--only <id>]... [--parallel 2]
//   each task proves in a guest of its own that what is right passes and what is wrong does not; no model, no money
// node rig/run.ts run   ... --model <route> [--effort high] [--script <file>] [--limit <usd> --most <usd> --ledger <file>]
//   each task is done by omne in a guest of its own. With a script no model is asked and nothing is spent
//   --hands own | <file with { name, command }>   by an agent that has only these hands, for a comparison of hands
// COMPUTER_BENCH_TART, COMPUTER_BENCH_MAC27 and COMPUTER_BENCH_OMNI15 name tart and the bases.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { LackingSchema, TaskSchema, type Lacking, type Task } from '../src/task.ts'
import { Guest } from './guest.ts'
import { startMeter, type Meter } from './meter.ts'
import { isDisturbed, does, proves, readTask, type Hands } from './one.ts'

const BASES = {
  mac27: process.env['COMPUTER_BENCH_MAC27'] ?? 'bench',
  omni15: process.env['COMPUTER_BENCH_OMNI15'] ?? 'omni',
} as const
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
const read = (file: string): Task | Lacking => {
  const said = readTask(file)
  const lacking = LackingSchema.safeParse(said)
  return lacking.success ? lacking.data : TaskSchema.parse(said)
}
const all = readdirSync(TASKS, { recursive: true, encoding: 'utf8' })
  .filter(name => name.endsWith('.task.json'))
  .toSorted()
  .map(name => ({ beside: dirname(join(TASKS, name)), task: read(join(TASKS, name)) }))
  .filter(({ task }) => values.only === undefined || values.only.includes(task.id))
if (all.length === 0) throw new Error('no such task')

/** The key stays on this machine: it is read from the main checkout, where it is kept out of Git. */
function key(): string {
  const git = ['rev-parse', '--path-format=absolute', '--git-common-dir']
  const common = spawnSync('git', git, { cwd: import.meta.dirname, encoding: 'utf8' }).stdout.trim()
  const file = join(dirname(common), '.env')
  const found = existsSync(file)
    ? /^OPENROUTER_API_KEY\s*=\s*(.+)$/mu.exec(readFileSync(file, 'utf8'))
    : null
  if (found === null) throw new Error(`no key in ${file.replace(homedir(), '~')}`)
  return found[1]!.trim().replaceAll(/^["']|["']$/gu, '')
}

const said = (file: string | undefined): unknown =>
  file === undefined ? undefined : JSON.parse(readFileSync(file, 'utf8'))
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

const queue = [...all]
const line = async (): Promise<void> => {
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const said = await one(next).catch(failure => `BROKE ${String(failure).slice(0, 1_500)}`)
    if (/^(?:NOT SOUND|BROKE|FAULT)/u.test(said)) process.exitCode = 1
    console.log(`${next.task.id}\t${said}`)
  }
}
await Promise.all(Array.from({ length: Number(values.parallel) }, line))
await (await shared)?.ends()
