// The live model matrix: real requests through the gateway, so it costs money and never runs in
// the ordinary test layers. Run from apps/harness-server after a build:
//   OPENROUTER_API_KEY=<key> pnpm run live-matrix --budget-usd <dollars> [--only <cell>]...
//     [--changed <commit>] [--record] [--out <directory>]
// The key goes only into the setup's standard input and the authorization header of the usage
// read. Each cell starts only while what was spent plus the dearest cell so far stays in budget.
import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createProtocolDriver, type ProtocolDriver } from '../support/matrix/protocol-driver.ts'
import {
  requiredCells,
  recordBaseline,
  currentModels,
  matrixCells,
  type Baseline,
  type MatrixRow,
  type LiveCell,
} from './cells.ts'
import {
  accountsOf,
  cacheOf,
  costOf,
  isCacheKind,
  runCacheCell,
  upstreamChecks,
} from './cache-cells.ts'
import { measure, turnsOf, type Measured, type Turn } from './measure.ts'
import { executeCells } from './execute.ts'
import {
  answered,
  capturedOf,
  reconcileCaptured,
  reconcileChecks,
  surveyCheck,
} from './reconcile.ts'
import { EXCHANGES_FILE, keyUsage, startServer, until } from './server.ts'

const here = dirname(fileURLToPath(import.meta.url))
const member = join(here, '..', '..')
const baselinePath = join(here, 'baseline.json')
const SURVEY_FILE = 'upstream-survey.json'
const QUESTIONS = [
  'Answer in one short sentence and use no tools: what is 17 times 3?',
  'Answer in one short sentence and use no tools: what is 19 times 4?',
  'Answer in one short sentence and use no tools: what is 23 times 5?',
]
const STALE_DAYS = 30

type Options = Readonly<{
  budgetUsd: number
  only: readonly string[]
  changed: string | null
  record: boolean
  out: string
}>

function optionsOf(args: readonly string[]): Options {
  let budgetUsd = Number.NaN
  const only: string[] = []
  let changed: string | null = null
  let record = false
  let out = join(tmpdir(), `live-matrix-${new Date().toISOString().replaceAll(':', '-')}`)
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index]
    const value = () => {
      const given = args[(index += 1)]
      if (given === undefined) throw new Error(`${flag} needs a value`)
      return given
    }
    if (flag === '--budget-usd') budgetUsd = Number(value())
    else if (flag === '--only') only.push(value())
    else if (flag === '--changed') changed = value()
    else if (flag === '--record') record = true
    else if (flag === '--out') out = value()
    else throw new Error(`unknown argument ${String(flag)}`)
  }
  if (!Number.isFinite(budgetUsd) || !(budgetUsd > 0))
    throw new Error('--budget-usd <dollars> is required and must be positive')
  return { budgetUsd, only, changed, record, out }
}

function chosen(cells: readonly LiveCell[], options: Options, baseline: Baseline) {
  if (options.only.length > 0) {
    const unknown = options.only.filter(id => !cells.some(cell => cell.id === id))
    if (unknown.length > 0) throw new Error(`no such cell: ${unknown.join(', ')}`)
    return cells.filter(cell => options.only.includes(cell.id))
  }
  if (options.changed === null) return cells
  const engines = spawnSync(
    'git',
    ['diff', '--name-only', options.changed, '--', 'packages/model/pi-ai-transport/src'],
    { cwd: join(member, '..', '..'), encoding: 'utf8' },
  )
  if (engines.status !== 0) throw new Error(`git diff failed: ${engines.stderr}`)
  if (engines.stdout.trim() !== '') return cells
  return requiredCells(cells, currentModels(), baseline)
}

async function runCell(
  driver: ProtocolDriver,
  cell: LiveCell,
): Promise<Readonly<{ measured: Measured; turns: readonly Turn[] }>> {
  const session = await driver.createSession()
  let current: string | null = null
  for (const [index, route] of cell.turns.entries()) {
    if (route !== current) {
      const selected = await driver.selectModel(session, route)
      if (selected !== 'succeeded') throw new Error(`select-model ${route} answered ${selected}`)
      current = route
    }
    const sent = await driver.send(session, QUESTIONS[index % QUESTIONS.length] ?? '')
    if (sent !== 'succeeded') throw new Error(`send-input answered ${sent}`)
    await until(
      `turn ${String(index + 1)} of ${cell.id}`,
      () => driver.readHistory(session),
      read => read.entries.filter(entry => entry.kind === 'run.terminal').length > index,
    )
    const observed = await driver.diagnostics(session)
    if (observed.outcome !== 'succeeded')
      throw new Error(`diagnostics answered ${observed.outcome}`)
    const history = await driver.readHistory(session)
    if (history.outcome !== 'succeeded' || !history.exhausted) throw new Error('incomplete history')
    const soFar = measure(turnsOf(cell.turns.slice(0, index + 1), observed.runs, history.entries))
    if (soFar.costUsd === null || soFar.unanswered > 0) break
  }
  const diagnostics = await driver.diagnostics(session)
  if (diagnostics.outcome !== 'succeeded')
    throw new Error(`diagnostics answered ${diagnostics.outcome}`)
  const history = await driver.readHistory(session)
  if (history.outcome !== 'succeeded' || !history.exhausted) throw new Error('incomplete history')
  const turns = turnsOf(cell.turns, diagnostics.runs, history.entries)
  return { measured: measure(turns), turns }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

async function runCache(
  driver: ProtocolDriver,
  cell: LiveCell,
  key: string,
  out: string,
): Promise<Readonly<{ measured: Measured; turns: readonly Turn[] }>> {
  const quiet = { hitRate: null, counted: 0, dropped: 0, misrouted: 0 }
  if (cell.kind === 'upstream') {
    const { checks, costUsd, survey } = await upstreamChecks(key, cell.turns[0] ?? '', sleep)
    writeFileSync(join(out, SURVEY_FILE), `${JSON.stringify(survey, null, 2)}\n`)
    const lost = { declared: 0, expired: 0, upstream: 0, unexplained: 0 }
    const cache = { read: 0, lost, unmeasured: 0, checks: [...checks, surveyCheck(survey)] }
    return { measured: { ...quiet, costUsd, unanswered: 0, cache }, turns: [] }
  }
  const turn = async (session: string, route: string, text: string, index: number) => {
    if (index === 0 && (await driver.selectModel(session, route)) !== 'succeeded')
      throw new Error(`select-model ${route} failed`)
    const sent = await driver.send(session, text)
    if (sent !== 'succeeded') throw new Error(`send-input answered ${sent}`)
    await until(
      `turn ${String(index + 1)} of ${cell.id}`,
      () => driver.readHistory(session),
      read => read.entries.filter(entry => entry.kind === 'run.terminal').length > index,
    )
  }
  const asking = { driver, turn, questions: QUESTIONS, sleep, until }
  // The server writes every exchange to one file: what this cell sent is what was appended while it ran.
  const exchanges = join(out, EXCHANGES_FILE)
  const before = existsSync(exchanges) ? readFileSync(exchanges, 'utf8').length : 0
  const { records, forkChanged } = await runCacheCell(asking, cell)
  const models = records.filter(record => record.subject.kind === 'model_call')
  const own = existsSync(exchanges) ? readFileSync(exchanges, 'utf8').slice(before) : ''
  const reconciled = reconcileCaptured(answered(capturedOf(own), accountsOf(records)))
  writeFileSync(
    join(out, `reconcile.${cell.kind}.json`),
    `${JSON.stringify(reconciled, null, 2)}\n`,
  )
  const cache = {
    ...cacheOf(records),
    ...(forkChanged === undefined ? {} : { forkChanged }),
    checks: reconcileChecks(reconciled),
  }
  const unanswered = models.length === 0 ? 1 : 0
  return { measured: { ...quiet, costUsd: costOf(records), unanswered, cache }, turns: [] }
}

async function main(): Promise<number> {
  const options = optionsOf(process.argv.slice(2))
  const key = process.env['OPENROUTER_API_KEY'] ?? ''
  if (key === '') throw new Error('OPENROUTER_API_KEY is required')
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as Baseline
  const models = currentModels()
  const allCells = matrixCells(models)
  const required = chosen(allCells, { ...options, only: [] }, baseline)
  const cells = chosen(allCells, options, baseline)
  if (cells.length === 0) throw new Error('no cells selected; no execution or baseline update')
  if (options.record && required.some(cell => !cells.some(selected => selected.id === cell.id)))
    throw new Error('--only omits required cells; cannot record this change')
  mkdirSync(options.out, { recursive: true })
  const spend = join(options.out, 'spend.tsv')
  writeFileSync(spend, 'time\tevent\tkey_usage_usd\n')
  const usage = async (event: string) =>
    appendFileSync(spend, `${new Date().toISOString()}\t${event}\t${String(await keyUsage(key))}\n`)
  await usage('before')
  console.log(
    `live matrix: ${String(cells.length)} cell(s), budget ${String(options.budgetUsd)} USD, out ${options.out}`,
  )
  const server = await startServer(key, options.out)
  let rows: readonly MatrixRow[] = []
  const saveResults = (current: readonly MatrixRow[] = rows) => {
    rows = current
    writeFileSync(join(options.out, 'results.json'), `${JSON.stringify(rows, null, 2)}\n`)
  }
  writeFileSync(
    join(options.out, 'required.json'),
    `${JSON.stringify(
      required.map(cell => cell.id),
      null,
      2,
    )}\n`,
  )
  try {
    const driver = createProtocolDriver(server.origin)
    await until(
      'the server to accept a registration',
      () => driver.register(),
      outcome => outcome === 'succeeded',
    )
    if ((await driver.login()) !== 'succeeded') throw new Error('login failed')
    // The release starts some models off for a tenant; the matrix measures every one it runs.
    await until(
      'the models of the cells to be turned on',
      () => driver.enableModels([...new Set(cells.flatMap(cell => cell.turns))]),
      outcome => outcome === 'succeeded',
    )
    rows = await executeCells(
      cells,
      baseline,
      options.budgetUsd,
      cell =>
        isCacheKind(cell.kind) ? runCache(driver, cell, key, options.out) : runCell(driver, cell),
      current => {
        saveResults(current)
        const row = current.at(-1)
        const rate = row?.measured?.hitRate
        console.log(
          `${String(row?.cell)}: ${String(row?.state)} hit=${rate === null || rate === undefined ? 'n/a' : rate.toFixed(3)} dropped=${String(row?.measured?.dropped ?? 'n/a')} cost=${String(row?.measured?.costUsd?.toFixed(6) ?? 'n/a')} ${row?.reasons.join('; ') ?? ''}`,
        )
      },
    )
  } finally {
    saveResults()
    await server.stop()
    await usage('after')
  }
  writeFileSync(join(options.out, 'results.json'), `${JSON.stringify(rows, null, 2)}\n`)
  const today = new Date().toISOString().slice(0, 10)
  for (const [id, entry] of Object.entries(baseline.cells))
    if (Date.now() - Date.parse(entry.measuredOn) > STALE_DAYS * 86_400_000)
      console.log(`${id}: measured ${entry.measuredOn}, more than ${String(STALE_DAYS)} days ago`)
  if (options.record) {
    const next = recordBaseline(allCells, models, baseline, rows, today)
    const staged = `${baselinePath}.${String(process.pid)}.tmp`
    writeFileSync(staged, `${JSON.stringify(next, null, 2)}\n`)
    renameSync(staged, baselinePath)
    const left = requiredCells(allCells, models, next)
    if (left.length > 0)
      console.log(
        `recorded what came out green; ${String(left.length)} cell(s) still to measure: ${left.map(cell => cell.id).join(' ')}`,
      )
  }
  return rows.length !== cells.length || rows.some(row => row.state !== 'green') ? 1 : 0
}

main().then(
  code => process.exit(code),
  error => {
    console.error(String(error instanceof Error ? error.message : error))
    process.exit(2)
  },
)
