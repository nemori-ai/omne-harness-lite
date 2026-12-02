import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { median } from '@omne-harness/perf-harness'
import { TOKEN_BYTES } from './replay.ts'
import type { RoundShape } from './script.ts'
import { ROOT } from './setting.ts'
import { shapeOf } from './shape.ts'
import { heldOf, stretchOf, STRICT, tierOf } from './suites/long.ts'
import {
  COMMIT_BYTES,
  COMMITS,
  GATEWAY,
  OWN_BYTES,
  OWN_TIME,
  READS,
  rungsOf,
  WALL,
} from './suites/scale.ts'
import { runRounds, type Step } from './trajectory.ts'

const USAGE = `Usage: replay <command>
  grow --shape <file> --data <directory> --states <directory> [--root <checkout>] [--until <tokens>]
        replay a shape from where the data directory stands, a chunk of rounds at a time; keep the
        steps and, each time the history passes a mark, the state
  measure --shape <file> --state <mark> --states <directory> --out <file> [--data <directory>]
        [--root <checkout>] [--steps <count>] [--profile <directory>] [--observe]
        put a kept state back where it was kept from (--data: its content is replaced), go on for
        some steps with the build of a checkout, write the steps; --state start needs no --data
        --observe: one client watches the session all the while, as the desktop does
  report --steps <file> [--steps <file> ...]
        print what a step costs by stretch, and the gates of a long session`

const MARKS = [1_000_000, 3_000_000, 5_000_000, 10_000_000]
const CHUNK_STEPS = 200
const DROP = 0.5

type Progress = Readonly<{
  nextRound: number
  session: string | null
  others: number
  settledBytes: number
  peakBytes: number
  lastBytes: number
  marked: readonly number[]
}>

const FRESH: Progress = {
  nextRound: 1,
  session: null,
  others: 0,
  settledBytes: 0,
  peakBytes: 0,
  lastBytes: 0,
  marked: [],
}

const historyOf = (progress: Progress): number =>
  Math.round((progress.settledBytes + progress.peakBytes) / TOKEN_BYTES)

function passed(progress: Progress, steps: readonly Step[]): Progress {
  let { settledBytes, peakBytes, lastBytes } = progress
  for (const step of steps) {
    if (step.requestBytes < lastBytes * DROP) {
      settledBytes += peakBytes
      peakBytes = 0
    }
    peakBytes = Math.max(peakBytes, step.requestBytes)
    lastBytes = step.requestBytes
  }
  return { ...progress, settledBytes, peakBytes, lastBytes }
}

function chunkOf(rounds: readonly RoundShape[], from: number): readonly RoundShape[] {
  const chunk: RoundShape[] = []
  let steps = 0
  for (const round of rounds.slice(from)) {
    chunk.push(round)
    steps += round.steps.length + 1
    if (steps >= CHUNK_STEPS) break
  }
  return chunk
}

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))

function packed(directory: string, into: string): void {
  const done = spawnSync('tar', ['-czf', into, '-C', directory, '.'], { stdio: 'inherit' })
  if (done.status !== 0)
    throw new Error(`the state was not kept: tar ended with ${String(done.status)}`)
}

function unpacked(from: string, into: string): void {
  const done = spawnSync('tar', ['-xzf', from, '-C', into], { stdio: 'inherit' })
  if (done.status !== 0)
    throw new Error(`the state was not opened: tar ended with ${String(done.status)}`)
}

const say = (line: string): void => void process.stderr.write(`${line}\n`)

async function grow(given: Readonly<Record<string, string | undefined>>): Promise<void> {
  const { shape: file, data, states } = given
  if (file === undefined || data === undefined || states === undefined) throw new Error(USAGE)
  const root = given['root'] ?? ROOT
  const until = Number(given['until'] ?? MARKS.at(-1))
  const tier = tierOf(shapeOf(readJson(file)), [1, 2])
  mkdirSync(states, { recursive: true })
  mkdirSync(data, { recursive: true })
  const progressFile = join(states, 'progress.json')
  let progress = existsSync(progressFile) ? (readJson(progressFile) as Progress) : FRESH
  const kept = (): readonly number[] => {
    const reached = MARKS.filter(
      mark => mark <= historyOf(progress) && !progress.marked.includes(mark),
    )
    for (const mark of reached) {
      packed(data, join(states, `state-${String(mark)}.tar.gz`))
      writeFileSync(join(states, `state-${String(mark)}.json`), JSON.stringify(progress))
    }
    progress = { ...progress, marked: [...progress.marked, ...reached] }
    writeFileSync(progressFile, JSON.stringify(progress))
    return reached
  }
  kept()
  while (progress.nextRound <= tier.rounds.length && historyOf(progress) < until) {
    const chunk = chunkOf(tier.rounds, progress.nextRound - 1)
    const started = Date.now()
    const { steps, session, others } = await runRounds({ root, dataDirectory: data }, chunk, {
      ...tier.setup,
      history: false,
      ...(progress.session === null
        ? {}
        : {
            resume: {
              session: progress.session,
              firstRound: progress.nextRound,
              othersBefore: progress.others,
            },
          }),
    })
    appendFileSync(
      join(states, 'steps.jsonl'),
      steps.map(step => `${JSON.stringify(step)}\n`).join(''),
    )
    progress = {
      ...passed(progress, steps),
      nextRound: progress.nextRound + chunk.length,
      session,
      others,
    }
    writeFileSync(progressFile, JSON.stringify(progress))
    const reached = kept()
    say(
      `rounds to ${String(progress.nextRound - 1)} of ${String(tier.rounds.length)}; history ${String(historyOf(progress))} tokens; compactions ${String(others)}; ${String(steps.length)} steps in ${String(Math.round((Date.now() - started) / 1000))} s${reached.length === 0 ? '' : `; kept ${reached.join(', ')}`}`,
    )
  }
}

async function measure(given: Readonly<Record<string, string | undefined>>): Promise<void> {
  const { shape: file, state, states, out } = given
  if (file === undefined || state === undefined || states === undefined || out === undefined)
    throw new Error(USAGE)
  const root = given['root'] ?? ROOT
  const wanted = Number(given['steps'] ?? '32')
  const tier = tierOf(shapeOf(readJson(file)), [1, 2])
  const at = state === 'start' ? FRESH : (readJson(join(states, `state-${state}.json`)) as Progress)
  const rounds: RoundShape[] = []
  for (const round of tier.rounds.slice(at.nextRound - 1)) {
    rounds.push(round)
    if (rounds.reduce((sum, one) => sum + one.steps.length, 0) >= wanted) break
  }
  const directory = await placeOf(given['data'], state, states)
  try {
    const { steps, frames } = await runRounds({ root, dataDirectory: directory }, rounds, {
      ...tier.setup,
      history: false,
      ...(given['observe'] === undefined ? {} : { observe: true }),
      ...(given['profile'] === undefined ? {} : { profileTo: given['profile'] }),
      ...(at.session === null
        ? {}
        : {
            resume: { session: at.session, firstRound: at.nextRound, othersBefore: at.others },
          }),
    })
    writeFileSync(out, steps.map(step => `${JSON.stringify(step)}\n`).join(''))
    say(
      `${String(steps.length)} steps from ${state} written to ${out}${frames === undefined ? '' : `; the watching client got ${String(frames)} frames`}`,
    )
  } finally {
    if (state === 'start') rmSync(directory, { recursive: true, force: true })
  }
}

const serving = (port: number): Promise<boolean> =>
  new Promise(resolve => {
    const socket = connect({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })

async function placeOf(data: string | undefined, state: string, states: string): Promise<string> {
  if (state === 'start') return mkdtempSync(join(states, 'measure-'))
  if (data === undefined)
    throw new Error('measure from a kept state needs --data: the directory the state was kept from')
  const port = join(data, 'port')
  if (existsSync(port) && (await serving(Number(readFileSync(port, 'utf8').trim()))))
    throw new Error(`a server answers from ${data}: stop it before its directory is replaced`)
  rmSync(data, { recursive: true, force: true })
  mkdirSync(data, { recursive: true })
  unpacked(join(states, `state-${state}.tar.gz`), data)
  return data
}

const QUANTITIES = [COMMITS, READS, COMMIT_BYTES, OWN_BYTES, WALL, GATEWAY, OWN_TIME]

function scalesOf(steps: readonly Step[]): readonly number[] {
  const last = Math.max(...steps.map(stretchOf))
  const top = 2 ** Math.floor(Math.log2(Math.max(1, last)))
  const scales: number[] = []
  for (let scale = top; scale >= 1 && scales.length < 5; scale /= 2) scales.unshift(scale)
  return scales
}

function report(files: readonly string[]): void {
  const steps = files.flatMap(file =>
    readFileSync(file, 'utf8')
      .split('\n')
      .filter(line => line !== '')
      .map(line => JSON.parse(line) as Step),
  )
  const scales = scalesOf(steps)
  const rungs = rungsOf(steps, scales, stretchOf)
  const shown = (value: number): string =>
    Number.isFinite(value) ? (Number.isInteger(value) ? String(value) : value.toFixed(1)) : 'none'
  const out = (line: string): void => void process.stdout.write(`${line}\n`)
  out(`${String(steps.length)} steps, ${String(Math.max(...steps.map(stretchOf)))} stretches`)
  out('')
  out(
    `| what a step costs | ${rungs.map(rung => `stretch ${String(rung.scale / 2 + (rung.scale === 1 ? 0.5 : 0))} to ${String(rung.scale)}`).join(' | ')} | last against first |`,
  )
  out(`| --- | ${rungs.map(() => '---').join(' | ')} | --- |`)
  out(`| steps | ${rungs.map(rung => String(rung.steps.length)).join(' | ')} | |`)
  const medianOf = (of: (step: Step) => number, among: readonly Step[]): number =>
    among.length === 0 ? Number.NaN : median(among.map(of))
  for (const quantity of QUANTITIES) {
    const values = rungs.map(rung => medianOf(quantity.of, rung.steps))
    const ratio = (values.at(-1) ?? Number.NaN) / (values[0] ?? Number.NaN)
    out(
      `| ${quantity.what} (${quantity.unit}) | ${values.map(shown).join(' | ')} | ${Number.isFinite(ratio) ? ratio.toFixed(3) : 'none'} |`,
    )
  }
  const requests = rungs.map(rung => medianOf(step => step.requestBytes, rung.steps))
  out(`| request bytes | ${requests.map(shown).join(' | ')} | |`)
  out('')
  const { gates, controls } = heldOf(steps, scales, STRICT)
  for (const gate of gates) out(`${gate.name}: ${gate.state}; ${gate.detail}`)
  const wrong = controls.filter(control => control.state !== control.expected)
  out(
    wrong.length === 0
      ? 'every sample that must fail failed, every sample that must pass passed'
      : `samples judged the wrong way: ${wrong.map(control => `${control.gate} (${control.expected})`).join('; ')}`,
  )
}

const { positionals, values } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  options: {
    shape: { type: 'string' },
    data: { type: 'string' },
    states: { type: 'string' },
    state: { type: 'string' },
    root: { type: 'string' },
    until: { type: 'string' },
    out: { type: 'string' },
    profile: { type: 'string' },
    observe: { type: 'boolean' },
    steps: { type: 'string', multiple: true },
  },
})
const [command] = positionals
const single = {
  ...values,
  steps: values.steps?.[0],
  observe: values.observe === true ? 'yes' : undefined,
} as Readonly<Record<string, string | undefined>>
if (command === 'grow') await grow(single)
else if (command === 'measure') await measure(single)
else if (command === 'report' && values.steps !== undefined) report(values.steps)
else {
  process.stderr.write(`${USAGE}\n`)
  process.exitCode = 2
}
