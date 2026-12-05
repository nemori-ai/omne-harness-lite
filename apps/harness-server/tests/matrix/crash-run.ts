import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createEnvironment, type Environment, type Launch } from '../support/matrix/environment.ts'
import { createProtocolDriver, type ProtocolDriver } from '../support/matrix/protocol-driver.ts'
import { startProviderStub, type ProviderStub } from '../support/matrix/provider-stub.ts'
import { readSessionLog, type SessionLog } from '../support/matrix/session-log.ts'
import { sleep, TURN_MS } from './cell.ts'

const PRELOAD = new URL('../support/matrix/commit-cut.mjs', import.meta.url).href
const EXPECTED_PATH = fileURLToPath(new URL('./crash-points.expected.json', import.meta.url))
const REPLY = 'crash-reply'
const INPUT = 'crash one'
const SCRIPTED_REPLIES = 10
const RECOVERY_MS = 20_000
const POLL_MS = 250
const SECOND_RUN_GRACE_MS = 2_000
const QUIET_MS = 3_000
const SESSION_QUIET_MS = 1_500
const CREATE_ATTEMPTS = 5
const CREATE_RETRY_MS = 1_000
const CUT_EXIT_MS = 5_000
const PARALLEL = 2

type Green = 'equivalent' | 'not-accepted'
type Red = 'diverged' | 'no-outcome'
type Result = Green | Red | 'error'
type Recorded = Readonly<Record<string, number>>
type Listed = Readonly<{ cut: string; result: Red; detail: string }>
// `batched` names the classes whose commits are grouped by timing: setting a new tenant up runs
// beside its first turn, so their count differs by run and only their presence is the basis.
type Expected = Readonly<{
  recorded: Recorded
  batched?: readonly string[]
  red: readonly Listed[]
}>
type Row = Readonly<{ cut: string; result: Result; detail: string; tookMs: number }>

type Rig = Readonly<{
  stub: ProviderStub
  env: Environment
  counts: string
  marker: string
  launch(cut?: string): Launch
}>

async function rig(): Promise<Rig> {
  const stub = await startProviderStub()
  for (let index = 0; index < SCRIPTED_REPLIES; index += 1)
    stub.push({ kind: 'reply', text: REPLY })
  const env = await createEnvironment({ modelUrl: stub.url, certPath: stub.certPath })
  const counts = join(env.base, 'cut', 'counts')
  const marker = join(env.base, 'cut', 'marker')
  mkdirSync(counts, { recursive: true })
  return {
    stub,
    env,
    counts,
    marker,
    launch: cut => ({
      nodeArgs: ['--import', PRELOAD],
      env: {
        CRASH_CUT_MARKER: marker,
        CRASH_CUT_COUNTS: counts,
        CRASH_CUT_STATE: env.stateDir,
        ...(cut === undefined ? {} : { CRASH_CUT_AT: cut }),
      },
    }),
  }
}

async function release(made: Rig, drivers: readonly ProtocolDriver[]): Promise<void> {
  for (const driver of drivers) driver.close()
  await made.env.dispose()
  await made.stub.close()
}

async function createSession(driver: ProtocolDriver): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await driver.createSession()
    } catch (error: unknown) {
      if (attempt === CREATE_ATTEMPTS) throw error
      await sleep(CREATE_RETRY_MS)
    }
  }
}

async function prepare(made: Rig): Promise<{ driver: ProtocolDriver; session: string }> {
  const driver = createProtocolDriver(made.env.origin)
  const registered = await driver.register()
  if (registered !== 'succeeded') throw new Error(`register answered ${registered}`)
  const session = await createSession(driver)
  await waitQuiet(
    () => readSessionLog(made.env.domainsDir, session)?.entries.length ?? 0,
    SESSION_QUIET_MS,
  )
  await waitQuiet(() => storedBytes(made.env.domainsDir), SESSION_QUIET_MS)
  writeFileSync(made.marker, '')
  return { driver, session }
}

// The bytes of every file the owner domains keep: a change means some owner is still writing, which
// includes the setting up of a new tenant that runs beside its first turn.
function storedBytes(dir: string): number {
  if (!existsSync(dir)) return 0
  let total = 0
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const at = join(dir, name.name)
    total += name.isDirectory() ? storedBytes(at) : existsSync(at) ? statSync(at).size : 0
  }
  return total
}

async function waitQuiet(measure: () => number, quietMs: number): Promise<void> {
  let seen = -1
  let stableSince = Date.now()
  while (Date.now() - stableSince < quietMs) {
    const now = measure()
    if (now !== seen) {
      seen = now
      stableSince = Date.now()
    }
    await sleep(POLL_MS)
  }
}

function cutOf(file: string): string {
  const at = file.lastIndexOf('-')
  return `${file.slice(0, at)}:${file.slice(at + 1)}`
}

function splitCut(cut: string): [string, number] {
  const at = cut.lastIndexOf(':')
  return [cut.slice(0, at), Number(cut.slice(at + 1))]
}

function byCut(left: string, right: string): number {
  const [leftKind, leftOrdinal] = splitCut(left)
  const [rightKind, rightOrdinal] = splitCut(right)
  return leftKind === rightKind ? leftOrdinal - rightOrdinal : leftKind < rightKind ? -1 : 1
}

function cutsOf(recorded: Recorded): string[] {
  return Object.entries(recorded)
    .flatMap(([kind, total]) =>
      Array.from({ length: total }, (_, index) => `${kind}:${String(index + 1)}`),
    )
    .sort(byCut)
}

async function waitFor<T>(probe: () => T | undefined, timeoutMs: number): Promise<T | undefined> {
  const until = Date.now() + timeoutMs
  for (;;) {
    const found = probe()
    if (found !== undefined) return found
    if (Date.now() > until) return undefined
    await sleep(POLL_MS)
  }
}

const settled = (log: SessionLog) =>
  log.terminals.length > 0 && log.started === log.terminals.length

function settledLog(made: Rig, session: string): SessionLog | undefined {
  const log = readSessionLog(made.env.domainsDir, session)
  return log !== null && settled(log) ? log : undefined
}

async function record(print: (line: string) => void): Promise<{
  recorded: Recorded
  threads: string[]
}> {
  const made = await rig()
  const drivers: ProtocolDriver[] = []
  try {
    await made.env.start([], made.launch())
    const { driver, session } = await prepare(made)
    drivers.push(driver)
    const sent = await driver.send(session, INPUT)
    if (sent !== 'succeeded') throw new Error(`send answered ${sent}`)
    const ended = await waitFor(() => settledLog(made, session), TURN_MS)
    if (ended === undefined) throw new Error('the recorded run did not settle')
    if (ended.terminals[0] !== 'completed' || ended.assistants[0] !== REPLY)
      throw new Error(`the recorded run is not a plain reply: ${JSON.stringify(ended.kinds)}`)
    await waitQuiet(() => readdirSync(made.counts).length, QUIET_MS)
    const recorded: Record<string, number> = {}
    const threads = new Set<string>()
    const entries = new Map<string, string>()
    for (const file of readdirSync(made.counts)) {
      const cut = cutOf(file)
      const [kind, ordinal] = splitCut(cut)
      recorded[kind] = Math.max(recorded[kind] ?? 0, ordinal)
      const [thread = '', count = ''] = readFileSync(join(made.counts, file), 'utf8').split(' ')
      threads.add(thread)
      entries.set(cut, count)
    }
    print(`recorded: ${JSON.stringify(recorded)}; threads ${[...threads].join(',')}`)
    print(
      `session log entries after each commit: ${cutsOf(recorded)
        .map(cut => entries.get(cut))
        .join(',')}`,
    )
    return { recorded, threads: [...threads] }
  } finally {
    await release(made, drivers)
  }
}

function judge(log: SessionLog | null, answered: string): { result: Result; detail: string } {
  if (log !== null && log.users.length === 0 && log.started === 0)
    return answered === 'succeeded'
      ? { result: 'diverged', detail: 'send answered succeeded, and the input is not in the log' }
      : { result: 'not-accepted', detail: 'the input is not in the log, and send did not succeed' }
  if (log === null || !settled(log))
    return {
      result: 'no-outcome',
      detail:
        log === null
          ? 'no session log'
          : `no terminal within ${String(RECOVERY_MS)} ms; ${String(log.users.length)} user messages, ${String(log.started)} runs started, ${String(log.assistants.length)} assistant messages, last entry ${String(log.kinds.at(-1))}`,
    }
  const differences = [
    log.terminals[0] === 'completed' ? '' : `terminal ${String(log.terminals[0])}`,
    log.users.length === 1 ? '' : `${String(log.users.length)} user messages`,
    log.assistants.length === 1 && log.assistants[0] === REPLY
      ? ''
      : `assistant messages ${JSON.stringify(log.assistants)}`,
    log.started === 1 ? '' : `${String(log.started)} runs started`,
  ].filter(text => text !== '')
  return differences.length === 0
    ? { result: 'equivalent', detail: 'one completed run, one user and one assistant message' }
    : { result: 'diverged', detail: differences.join('; ') }
}

async function crash(cut: string): Promise<Row> {
  const began = Date.now()
  const made = await rig()
  const drivers: ProtocolDriver[] = []
  const row = (result: Result, detail: string): Row => ({
    cut,
    result,
    detail,
    tookMs: Date.now() - began,
  })
  try {
    await made.env.start([], made.launch(cut))
    const { driver, session } = await prepare(made)
    drivers.push(driver)
    let answered = 'no answer'
    void driver.send(session, INPUT).then(
      outcome => (answered = outcome),
      () => (answered = 'connection error'),
    )
    const [kind, ordinal] = splitCut(cut)
    const reached = await waitFor(
      () => (existsSync(join(made.counts, `${kind}-${String(ordinal)}`)) ? true : undefined),
      TURN_MS,
    )
    if (reached === undefined) return row('error', 'the cut point was never reached')
    const gone = await waitFor(() => (made.env.running() ? undefined : true), CUT_EXIT_MS)
    if (gone === undefined) return row('error', 'the server was still alive at the cut point')
    await made.env.start()
    const ended = await waitFor(() => settledLog(made, session), RECOVERY_MS)
    if (ended !== undefined) await sleep(SECOND_RUN_GRACE_MS)
    const judged = judge(readSessionLog(made.env.domainsDir, session), answered)
    return row(judged.result, `${judged.detail}; send answered ${answered}`)
  } catch (error: unknown) {
    return row('error', String(error instanceof Error ? error.message : error).slice(0, 300))
  } finally {
    const dump = process.env.CRASH_DUMP_DIR
    if (dump !== undefined)
      writeFileSync(join(dump, `${cut.replaceAll('/', '_')}.server.log`), made.env.output())
    await release(made, drivers)
  }
}

async function pool(cuts: readonly string[], print: (line: string) => void): Promise<Row[]> {
  const rows: Row[] = []
  let next = 0
  const lane = async () => {
    while (next < cuts.length) {
      const cut = cuts[next]
      next += 1
      if (cut === undefined) return
      const done = await crash(cut)
      rows.push(done)
      print(
        `${done.cut.padEnd(48)}${done.result.padEnd(12)}${String(Math.round(done.tookMs / 1000)).padEnd(6)}${done.detail.slice(0, 300)}`,
      )
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, lane))
  return rows.sort((left, right) => byCut(left.cut, right.cut))
}

function readExpected(): Expected {
  if (!existsSync(EXPECTED_PATH)) return { recorded: {}, red: [] }
  return JSON.parse(readFileSync(EXPECTED_PATH, 'utf8')) as Expected
}

const { values } = parseArgs({
  args: process.argv.slice(2).filter(arg => arg !== '--'),
  options: {
    only: { type: 'string', multiple: true },
    out: { type: 'string' },
    record: { type: 'boolean' },
  },
})

const print = (line: string) => process.stdout.write(`${line}\n`)
const began = Date.now()
const { recorded, threads } = await record(print)
const all = cutsOf(recorded)
if (values.record === true) {
  print(all.join('\n'))
  process.exit(all.length > 0 ? 0 : 1)
}

const expected = readExpected()
const batched = new Set(expected.batched ?? [])
const counted = (cuts: readonly string[]) => cuts.filter(cut => !batched.has(splitCut(cut)[0]))
const basis = cutsOf(expected.recorded)
const extra = counted(all).filter(cut => !basis.includes(cut))
const missing = [
  ...basis.filter(cut => !all.includes(cut)),
  ...[...batched].filter(kind => recorded[kind] === undefined).map(kind => `${kind}:1`),
]
const only = values.only ?? []
const unknown = only.filter(cut => !all.includes(cut))
// A batched class is judged by presence, so one cut of it stands for all: the rest differ only in
// timing, and setting a new tenant up makes them number in the hundreds.
const firsts = [...batched].filter(kind => recorded[kind] !== undefined).map(kind => `${kind}:1`)
const chosen =
  only.length > 0
    ? all.filter(cut => only.includes(cut))
    : all.filter(cut => !batched.has(splitCut(cut)[0])).concat(firsts)
const rows = await pool(chosen, print)

const listed = new Map(expected.red.map(entry => [entry.cut, entry]))
const errors = rows.filter(row => row.result === 'error')
const red = rows.filter(row => row.result === 'diverged' || row.result === 'no-outcome')
const unlisted = red.filter(row => !listed.has(row.cut))
const count = (result: Result) => String(rows.filter(row => row.result === result).length)
const greened = rows.filter(
  row => (row.result === 'equivalent' || row.result === 'not-accepted') && listed.has(row.cut),
)

const out =
  values.out ??
  join(tmpdir(), `crash-matrix-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
mkdirSync(dirname(out), { recursive: true })
writeFileSync(
  out,
  `${JSON.stringify({ tookMs: Date.now() - began, recorded, threads, rows }, null, 2)}\n`,
)

print(
  `cuts ${String(rows.length)}: ${count('equivalent')} equivalent, ${count('not-accepted')} not accepted, ${String(red.length)} red, ${String(errors.length)} errors; ${String(Math.round((Date.now() - began) / 1000))} s; ${out}`,
)
for (const row of greened) print(`no longer red, still listed: ${row.cut}`)
for (const row of unlisted) print(`red and not listed: ${row.cut} ${row.result}: ${row.detail}`)
for (const row of errors) print(`error: ${row.cut}: ${row.detail}`)
for (const cut of unknown) print(`not a recorded cut: ${cut}`)
if (extra.length > 0 || missing.length > 0)
  print(
    `recorded cuts differ from the list's basis: extra ${JSON.stringify(extra)}, missing ${JSON.stringify(missing)}`,
  )
const failed =
  unlisted.length > 0 ||
  errors.length > 0 ||
  unknown.length > 0 ||
  extra.length > 0 ||
  missing.length > 0
process.exit(failed ? 1 : 0)
