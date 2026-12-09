import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createEnvironment, type Environment, type Launch } from '../support/matrix/environment.ts'
import { createProtocolDriver, type ProtocolDriver } from '../support/matrix/protocol-driver.ts'
import { startProviderStub, type ProviderStub } from '../support/matrix/provider-stub.ts'
import { readSessionLog, type SessionLog } from '../support/matrix/session-log.ts'
import { shellCommand, sleep, TURN_MS } from './cell.ts'

const PRELOAD = new URL('../support/matrix/commit-cut.mjs', import.meta.url).href
const EXPECTED_PATH = fileURLToPath(new URL('./crash-points.expected.json', import.meta.url))
const REPLY = 'crash-reply'
const INPUT = 'crash one'
const SECOND_INPUT = 'crash two'
const SECOND_REPLY = 'crash-reply-two'
const BUNDLED = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../config/serve.distribution.json', import.meta.url)),
    'utf8',
  ),
) as { rows: unknown[] }
const SCRIPTED_REPLIES = 10
const RECOVERY_MS = 20_000
const PROCESS_RECOVERY_MS = 90_000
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
type Result = Green | Red | 'error' | 'unknown-recorded' | 'not-reached'
type Recorded = Readonly<Record<string, number>>
type Listed = Readonly<{ cut: string; result: Red; detail: string }>
// `batched` names the classes whose commits are grouped by timing: setting a new tenant up runs
// beside its first turn, so their count differs by run and only their presence is the basis.
type Expected = Readonly<{
  recorded: Recorded
  batched?: readonly string[]
  /** Batched classes that work beside the turn writes, so a turn may pass without one: judged when there. */
  occasional?: readonly string[]
  /** Classes whose commits group by timing within one turn: every recorded cut runs, the count may lie in the range. */
  varying?: Readonly<Record<string, readonly [number, number]>>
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

function judge(
  log: SessionLog | null,
  answered: string,
  asked: number,
): { result: Result; detail: string } {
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
  // A crash while the request may be out leaves its result unknown: the run ends failed, nothing is sent again.
  const lost =
    log.terminals[0] === 'failed' &&
    log.users.length === 1 &&
    log.started === 1 &&
    !log.assistants.includes(REPLY) &&
    asked <= 1
  if (lost)
    return {
      result: 'unknown-recorded',
      detail: `the run ended failed with the result unknown; ${String(asked)} model requests`,
    }
  const differences = [
    asked <= 1 ? '' : `${String(asked)} model requests for one input`,
    log.terminals[0] === 'completed' ? '' : `terminal ${String(log.terminals[0])}`,
    log.users.length === 1 ? '' : `${String(log.users.length)} user messages`,
    log.assistants.length === 1 && log.assistants[0] === REPLY
      ? ''
      : `assistant messages ${JSON.stringify(log.assistants)}`,
    log.started === 1 ? '' : `${String(log.started)} runs started`,
  ].filter(text => text !== '')
  if (differences.length === 0)
    return { result: 'equivalent', detail: 'one completed run, one user and one assistant message' }
  const terminal = log.entries.find(entry => entry.kind === 'run.terminal')?.body['terminal']
  return {
    result: 'diverged',
    detail: `${differences.join('; ')}; terminal ${JSON.stringify(terminal).slice(0, 400)}`,
  }
}

/** A class whose count varies commits this often only in some runs: past its least count, a run that
 *  never made the commit and completed whole had no such cut. Anything else is an error. */
async function unreached(
  made: Awaited<ReturnType<typeof rig>>,
  session: string,
  cut: string,
  answered: () => string,
): Promise<[Result, string]> {
  const [kind, ordinal] = splitCut(cut)
  const least = varying[kind]?.[0]
  if (least === undefined || ordinal <= least) return ['error', 'the cut point was never reached']
  await waitFor(() => settledLog(made, session), RECOVERY_MS)
  const asked = made.stub.arrivals().filter(arrival => arrival.lastUserText === INPUT).length
  const judged = judge(readSessionLog(made.env.domainsDir, session), answered(), asked)
  return judged.result === 'equivalent' && made.env.running()
    ? [
        'not-reached',
        `this run committed the class fewer times and completed whole; send answered ${answered()}`,
      ]
    : ['error', `the cut point was never reached and the run did not complete: ${judged.detail}`]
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
    if (reached === undefined) return row(...(await unreached(made, session, cut, () => answered)))
    const gone = await waitFor(() => (made.env.running() ? undefined : true), CUT_EXIT_MS)
    if (gone === undefined) return row('error', 'the server was still alive at the cut point')
    await made.env.start()
    const ended = await waitFor(() => settledLog(made, session), RECOVERY_MS)
    if (ended !== undefined) await sleep(SECOND_RUN_GRACE_MS)
    const asked = made.stub.arrivals().filter(arrival => arrival.lastUserText === INPUT).length
    const judged = judge(readSessionLog(made.env.domainsDir, session), answered, asked)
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

type ProcessColumn = 'worker' | 'storage' | 'daemon' | 'move'
const PROCESS_COLUMNS: readonly ProcessColumn[] = ['worker', 'storage', 'daemon', 'move']
const MOVE_REPLY_DELAY_MS = 6_000

type Child = Readonly<{ pid: number; role: string; slot: number }>

function childrenOf(parent: number | undefined): Child[] {
  const listed = spawnSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).stdout
  return listed.split('\n').flatMap(line => {
    const found = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (found === null || Number(found[2]) !== parent) return []
    const command = found[3] ?? ''
    return [
      {
        pid: Number(found[1]),
        role: / --role (\w+)/.exec(command)?.[1] ?? '',
        slot: Number(/ --slot (\d+)/.exec(command)?.[1] ?? '0'),
      },
    ]
  })
}

type Listed_ = Readonly<{ pid: number; ppid: number; pgid: number }>

function processes(): Listed_[] {
  const listed = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid=,stat='], { encoding: 'utf8' }).stdout
  return listed.split('\n').flatMap(line => {
    const [pid = '', ppid = '', pgid = '', stat = ''] = line.trim().split(/\s+/)
    if (pid === '' || stat.startsWith('Z')) return []
    return [{ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid) }]
  })
}

/** Every process below the daemon, and the process groups those processes lead. */
function treeOf(root: number): Readonly<{ pids: number[]; groups: number[] }> {
  const all = processes()
  const pids: number[] = []
  let frontier = [root]
  while (frontier.length > 0) {
    const next = all.filter(each => frontier.includes(each.ppid)).map(each => each.pid)
    pids.push(...next)
    frontier = next
  }
  const groups = all.filter(each => pids.includes(each.pid) && each.pgid === each.pid)
  return { pids, groups: groups.map(each => each.pgid) }
}

/** What is left of a tree: its processes that still run, and whoever is still in a group it led. */
function leftOf(tree: Readonly<{ pids: number[]; groups: number[] }>): number[] {
  const all = processes()
  return all
    .filter(each => tree.pids.includes(each.pid) || tree.groups.includes(each.pgid))
    .map(each => each.pid)
}

function effectLines(path: string): number {
  if (!existsSync(path)) return 0
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(line => line !== '').length
}

async function startDaemon(made: Rig): Promise<readonly string[]> {
  const distribution = join(made.env.base, 'daemon-distribution.json')
  writeFileSync(distribution, JSON.stringify({ ...BUNDLED, profile: 'daemon', workers: 2 }))
  const args = ['--distribution', distribution]
  await made.env.start(args, made.launch())
  return args
}

function slotOf(made: Rig, named: string): number | undefined {
  const routed = made.env
    .records()
    .filter(record => record.kind === 'route' && String(record['unit']).endsWith(`/${named}`))
    .at(-1)
  return typeof routed?.['slot'] === 'number' ? routed['slot'] : undefined
}

/** Sends the door a request of a unit that does not exist until one lands on the slot of the session: the door
 *  then has two units it gave that worker, and a fall is put on both. Its name sorts before any session's. */
async function putBeside(made: Rig, session: string): Promise<string | undefined> {
  const routed = made.env
    .records()
    .filter(record => record.kind === 'route' && String(record['unit']).endsWith(`/${session}`))
    .at(-1)
  const slot = slotOf(made, session)
  if (routed === undefined || slot === undefined) return undefined
  const tenant = String(routed['unit']).slice(0, -(session.length + 1))
  for (let at = 0; at < 4; at += 1) {
    const named = `-beside-${String(at)}`
    await fetch(`http://127.0.0.1:${String(made.env.port)}/api/session/v1/send-input`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'omne-acting-tenant': tenant },
      body: JSON.stringify({ session: named, text: 'x' }),
    })
      .then(answer => answer.arrayBuffer())
      .catch(() => undefined)
    if (slotOf(made, named) === slot) return named
  }
  return undefined
}

function targetOf(
  column: ProcessColumn,
  made: Rig,
  session: string,
  children: readonly Child[],
): number | undefined {
  if (column === 'daemon') return made.env.pid()
  if (column === 'storage') return children.find(child => child.role === 'storage')?.pid
  const routed = made.env
    .records()
    .filter(record => record.kind === 'route' && String(record['unit']).includes(session))
    .at(-1)
  const slot = typeof routed?.['slot'] === 'number' ? routed['slot'] : 0
  return children.find(child => child.role === 'worker' && child.slot === slot)?.pid
}

function judgeProcessKill(
  log: SessionLog | null,
  seen: Readonly<{ asked: number; effects: number }>,
): { result: Result; detail: string } {
  if (log === null) return { result: 'no-outcome', detail: 'no session log' }
  if (!settled(log))
    return {
      result: 'no-outcome',
      detail: `no terminal; ${String(log.users.length)} user messages, ${String(log.started)} runs started, ${String(log.assistants.length)} assistant messages`,
    }
  const problems: string[] = []
  if (log.users.length !== 1) problems.push(`${String(log.users.length)} user messages`)
  if (log.started !== 1) problems.push(`${String(log.started)} runs started`)
  if (log.terminals.length !== 1) problems.push(`${String(log.terminals.length)} terminals`)
  else if (log.terminals[0] === 'completed') {
    if (
      log.assistants.filter(text => text === REPLY).length !== 1 ||
      log.assistants.at(-1) !== REPLY
    )
      problems.push(`assistant messages ${JSON.stringify(log.assistants)}`)
  } else if (log.terminals[0] !== 'failed') problems.push(`terminal ${String(log.terminals[0])}`)
  else if (log.assistants.includes(REPLY))
    problems.push('a failed run kept the reply of the request that was lost')
  if (seen.asked !== 2) problems.push(`${String(seen.asked)} model requests, 2 expected`)
  if (seen.effects !== 1) problems.push(`${String(seen.effects)} tool effects, 1 expected`)
  if (problems.length > 0) return { result: 'diverged', detail: problems.join('; ') }
  return log.terminals[0] === 'completed'
    ? {
        result: 'equivalent',
        detail: 'the run continued and completed; one request per step, one tool effect',
      }
    : {
        result: 'unknown-recorded',
        detail: 'the lost call is recorded unknown; one request per step, one tool effect',
      }
}

async function processKill(column: ProcessColumn): Promise<Row> {
  const began = Date.now()
  const made = await rig()
  const drivers: ProtocolDriver[] = []
  const row = (result: Result, detail: string): Row => ({
    cut: `process:${column}`,
    result,
    detail,
    tookMs: Date.now() - began,
  })
  const effects = join(made.env.workspace, 'effects.log')
  const moving = column === 'move'
  let args: readonly string[] = []
  try {
    args = await startDaemon(made)
    const { driver, session } = await prepare(made)
    drivers.push(driver)
    made.stub.clear()
    made.stub.push(
      {
        kind: 'tool-call',
        name: 'Shell',
        arguments: shellCommand(`echo effect >> ${effects}`),
      },
      { kind: 'reply', text: REPLY, firstByteDelayMs: moving ? MOVE_REPLY_DELAY_MS : 1_500 },
    )
    if ((await driver.send(session, INPUT)) !== 'succeeded')
      return row('error', 'the input was not accepted')
    const ran = await waitFor(() => (effectLines(effects) > 0 ? true : undefined), TURN_MS)
    if (ran === undefined) return row('error', 'the tool effect never happened')
    if (!(await made.stub.waitArrivals(2, TURN_MS)))
      return row('error', 'the second model request never arrived')
    const from = slotOf(made, session)
    if (moving && (await putBeside(made, session)) === undefined)
      return row('error', 'no unit could be put beside the session on its slot')
    const children = childrenOf(made.env.pid())
    const target = targetOf(column, made, session, children)
    if (target === undefined) return row('error', `no ${column} process to kill`)
    const tree = column === 'daemon' ? treeOf(target) : undefined
    process.kill(target, 'SIGKILL')
    if (tree !== undefined) {
      if (tree.pids.length < 3)
        return row('error', `the daemon had ${String(tree.pids.length)} processes below it`)
      const gone = await waitFor(() => (leftOf(tree).length === 0 ? true : undefined), RECOVERY_MS)
      if (gone === undefined)
        return row(
          'diverged',
          `of the ${String(tree.pids.length)} processes and ${String(tree.groups.length)} groups below the killed daemon, ${JSON.stringify(leftOf(tree))} still run`,
        )
      await waitFor(() => (made.env.running() ? undefined : true), CUT_EXIT_MS)
      await made.env.start(args, made.launch())
    } else {
      const role = column === 'storage' ? 'storage' : 'worker'
      const replaced = await waitFor(
        () =>
          childrenOf(made.env.pid()).some(child => child.role === role && child.pid !== target)
            ? true
            : undefined,
        RECOVERY_MS,
      )
      if (replaced === undefined) return row('error', `the daemon did not restart its ${role}`)
    }
    const ended = await waitFor(() => settledLog(made, session), PROCESS_RECOVERY_MS)
    if (ended !== undefined) await sleep(SECOND_RUN_GRACE_MS)
    const log = readSessionLog(made.env.domainsDir, session)
    const asked = made.stub.arrivals().filter(arrival => arrival.lastUserText === INPUT).length
    const judged = judgeProcessKill(log, { asked, effects: effectLines(effects) })
    if (made.env.records().some(record => record.kind === 'unit-poisoned'))
      return row('diverged', 'one crash poisoned the unit')
    if (judged.result !== 'equivalent' && judged.result !== 'unknown-recorded')
      return row(judged.result, judged.detail)
    if (moving && slotOf(made, session) === from)
      return row('diverged', `the session stayed on slot ${String(from)}: nothing was parted`)
    made.stub.push({ kind: 'reply', text: SECOND_REPLY })
    if ((await driver.send(session, SECOND_INPUT)) !== 'succeeded')
      return row('error', 'the input after recovery was not accepted')
    const second = await waitFor(() => {
      const now = readSessionLog(made.env.domainsDir, session)
      return now !== null && now.terminals.length === 2 ? now : undefined
    }, RECOVERY_MS)
    if (second === undefined || second.terminals[1] !== 'completed')
      return row(
        'diverged',
        `the turn after recovery did not complete: ${JSON.stringify(second?.terminals ?? [])}`,
      )
    return row(judged.result, `${judged.detail}; the next turn completed exactly once`)
  } catch (error: unknown) {
    return row('error', String(error instanceof Error ? error.message : error).slice(0, 300))
  } finally {
    const dump = process.env.CRASH_DUMP_DIR
    if (dump !== undefined)
      writeFileSync(join(dump, `process-${column}.server.log`), made.env.output())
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
    processes: { type: 'boolean' },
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
const batched = new Set([...(expected.batched ?? []), ...(expected.occasional ?? [])])
const counted = (cuts: readonly string[]) => cuts.filter(cut => !batched.has(splitCut(cut)[0]))
const varying = expected.varying ?? {}
const fixed = (cuts: readonly string[]) =>
  cuts.filter(cut => varying[splitCut(cut)[0]] === undefined)
const outOfRange = Object.entries(varying).flatMap(([kind, [least, most]]) => {
  const count = recorded[kind] ?? 0
  return count >= least && count <= most ? [] : [`${kind}:${String(count)}`]
})
const basis = cutsOf(expected.recorded)
const extra = [...fixed(counted(all)).filter(cut => !basis.includes(cut)), ...outOfRange]
const missing = [
  ...fixed(basis).filter(cut => !all.includes(cut)),
  ...(expected.batched ?? []).filter(kind => recorded[kind] === undefined).map(kind => `${kind}:1`),
]
const only = values.only ?? []
const onlyCuts = only.filter(cut => !cut.startsWith('process:'))
const onlyProcesses = only
  .filter(cut => cut.startsWith('process:'))
  .map(cut => cut.slice('process:'.length))
  .filter((column): column is ProcessColumn => PROCESS_COLUMNS.includes(column as ProcessColumn))
const unknown = onlyCuts.filter(cut => !all.includes(cut))
// A batched class is judged by presence, so one cut of it stands for all: the rest differ only in
// timing, and setting a new tenant up makes them number in the hundreds.
const firsts = [...batched].filter(kind => recorded[kind] !== undefined).map(kind => `${kind}:1`)
const chosen =
  onlyCuts.length > 0
    ? all.filter(cut => onlyCuts.includes(cut))
    : all.filter(cut => !batched.has(splitCut(cut)[0])).concat(firsts)
const runCuts =
  values.processes === true || (only.length > 0 && onlyCuts.length === 0) ? [] : chosen
const rows = await pool(runCuts, print)

const processChosen =
  onlyProcesses.length > 0
    ? onlyProcesses
    : values.processes === true || only.length === 0
      ? PROCESS_COLUMNS
      : []
const processRows: Row[] = []
for (const column of processChosen) {
  const done = await processKill(column)
  processRows.push(done)
  print(
    `${done.cut.padEnd(48)}${done.result.padEnd(12)}${String(Math.round(done.tookMs / 1000)).padEnd(6)}${done.detail.slice(0, 300)}`,
  )
}

const listed = new Map(expected.red.map(entry => [entry.cut, entry]))
const errors = rows.filter(row => row.result === 'error')
const red = rows.filter(row => row.result === 'diverged' || row.result === 'no-outcome')
const unlisted = red.filter(row => !listed.has(row.cut))
const count = (result: Result) => String(rows.filter(row => row.result === result).length)
const greened = rows.filter(
  row =>
    (row.result === 'equivalent' ||
      row.result === 'not-accepted' ||
      row.result === 'unknown-recorded') &&
    listed.has(row.cut),
)

const out =
  values.out ??
  join(tmpdir(), `crash-matrix-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
mkdirSync(dirname(out), { recursive: true })
writeFileSync(
  out,
  `${JSON.stringify({ tookMs: Date.now() - began, recorded, threads, rows, processes: processRows }, null, 2)}\n`,
)

print(
  `cuts ${String(rows.length)}: ${count('equivalent')} equivalent, ${count('not-accepted')} not accepted, ${count('unknown-recorded')} recorded unknown, ${count('not-reached')} not reached, ${String(red.length)} red, ${String(errors.length)} errors; ${String(Math.round((Date.now() - began) / 1000))} s; ${out}`,
)
const processGreen = processRows.filter(
  row => row.result === 'equivalent' || row.result === 'unknown-recorded',
)
print(
  `process kills ${String(processRows.length)}: ${String(processGreen.filter(row => row.result === 'equivalent').length)} continued, ${String(processGreen.filter(row => row.result === 'unknown-recorded').length)} recorded unknown, ${String(processRows.length - processGreen.length)} red`,
)
for (const row of processRows)
  if (!processGreen.includes(row)) print(`process red: ${row.cut} ${row.result}: ${row.detail}`)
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
  missing.length > 0 ||
  processGreen.length !== processRows.length
process.exit(failed ? 1 : 0)
