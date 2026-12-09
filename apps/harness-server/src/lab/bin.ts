#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import type { StorageReadings } from '@omne-harness/sql-contract'
import { every } from '@omne-harness/time-source'
import { answerParent } from '../parent-channel.ts'
import type { AskChild } from '../daemon.ts'
import { hostTime } from '../entry/time.ts'
import { resolveLocations } from '../local/locations.ts'
import {
  NotSetUpError,
  SERVE_OPTIONS,
  UsageError,
  recordWriter,
  serveInputs,
  type ServeInputs,
  type ServeValues,
  serveUntilStopped,
  setupCommand,
} from '../local/serve-command.ts'
import { declaredProfile } from '../plugin-tree.ts'
import { endProcess } from '../process-end.ts'
import { claimLabRoot } from '../state-instance.ts'
import { createLabClock, readSavedTime, saveTime } from './clock.ts'
import { answer, parseDuration, readingOf } from './control.ts'
import { startModelGateway, type ModelGateway } from './model-gateway/gateway.ts'
import {
  answeredBy,
  parseModelScript,
  providerUrlOf,
  withCompactionTrigger,
  withModelRoute,
  type ModelScript,
} from './model-gateway/script.ts'
import { LAB_EXAMINER_ROW, labExaminerRow } from './examiner.ts'
import { LAB_PROGRAMS_ROW, labProgramsRow } from './programs.ts'
import {
  LAB_READINGS_ROW,
  labReadingsRow,
  labVisibility,
  everyStorage,
  stepLine,
  stepReadings,
  storageLine,
  type ReadNow,
  type ReadingsSource,
  entryKindsLine,
  withStatementReadings,
} from './readings.ts'
import { slotStandings } from '../slot-standing.ts'

const USAGE =
  'usage: harness-server-lab setup [setup options]\n' +
  '       harness-server-lab serve [serve options] [--skip <duration>] [--speed <factor>] [--model-script <file>]\n' +
  '           [--examiner-model <model>] [--compaction-trigger <percent>]\n' +
  '--model-script: the model is a script read from the file at each request, not a provider;\n' +
  '    the requests its `provider` rules fit go to the provider as they came.\n' +
  '--examiner-model: every examination of a goal runs under this model, whatever the tenant set.\n' +
  '--compaction-trigger: a compaction is due at this share of the window of the model, 1 to 100.\n' +
  '--declare-placement <tool>=<pure|pty|host-files>: under the daemon profile, a worker takes the tool to\n' +
  '    declare this of where it may run, though its definition declares nothing; may be given more than once.\n' +
  '--simulate-queued <worker-n>=<count>: under the daemon profile, that worker tells of this many more\n' +
  '    calls than it holds, so that placing sees a backlog there; may be given more than once.\n' +
  '--no-step-readings: a step line carries no storage readings and the model is answered at once;\n' +
  '    `readings` still answers them.\n' +
  'Control lines on standard input: read | skip <duration> | set <UTC instant> | speed <factor> | readings | entry-kinds'

const LAB_OPTIONS = {
  ...SERVE_OPTIONS,
  skip: { type: 'string' },
  speed: { type: 'string' },
  'model-script': { type: 'string' },
  'examiner-model': { type: 'string' },
  'compaction-trigger': { type: 'string' },
  'no-step-readings': { type: 'boolean' },
  'declare-placement': { type: 'string', multiple: true },
  'simulate-queued': { type: 'string', multiple: true },
} as const

const PROTOCOL = 'simulated-clock'

/** The state directory a lab command works on: the one given, or the local one. */
function labStateDir(given: string | undefined): string {
  if (given !== undefined) return given
  const located = resolveLocations({
    platform: process.platform,
    env: process.env,
    home: homedir(),
  })
  if (located.kind === 'refused') throw new UsageError(located.message)
  return located.locations.stateDir
}

function claimed(dir: string): boolean {
  const claim = claimLabRoot(dir)
  if (claim.kind === 'claimed') return true
  process.stderr.write(`lab: ${claim.reason}\n`)
  return false
}

/** The script in `file` as it is now: parsed again when the file changed, so a journey can change it and a long script is not parsed at every request. */
function scriptReader(file: string): () => ModelScript {
  let held: Readonly<{ stamp: string; script: ModelScript }> | undefined
  return () => {
    const { ino, size, mtimeNs } = statSync(file, { bigint: true })
    const stamp = `${String(ino)}:${String(size)}:${String(mtimeNs)}`
    if (held?.stamp !== stamp)
      held = { stamp, script: parseModelScript(readFileSync(file, 'utf8')) }
    return held.script
  }
}

/** A gateway that answers every model request by the script in `file`; what the script leaves to the provider is passed on. */
async function scriptedModel(file: string, readings: ReadNow): Promise<ModelGateway> {
  const read = scriptReader(file)
  try {
    read()
  } catch (error) {
    throw new UsageError(`--model-script ${file}: ${(error as Error).message}`)
  }
  const gateway = await startModelGateway(
    async request => {
      const { step, answer } = answeredBy(read(), request)
      const storage = await readings()
      recordWriter(stepLine(request, { read: storage === null ? null : () => storage }, step))
      return answer
    },
    request => providerUrlOf(read(), request),
  )
  gateway.trustInProcess()
  process.env['NODE_EXTRA_CA_CERTS'] = gateway.certPath
  return gateway
}

type LabModel = Readonly<{ route(inputs: ServeInputs): ServeInputs; close(): Promise<void> }>
const PROVIDERS: LabModel = { route: inputs => inputs, close: async () => {} }

/** Where the model requests of this run go: to the providers, or to the script the option names. */
async function labModel(script: string | undefined, readings: ReadNow): Promise<LabModel> {
  if (script === undefined) return PROVIDERS
  const gateway = await scriptedModel(script, readings)
  return {
    route(inputs) {
      const layer = inputs.operator as Parameters<typeof withModelRoute>[0] | undefined
      if (layer === undefined) throw new UsageError('--model-script needs an operator layer')
      return { ...inputs, operator: withModelRoute(layer, gateway.url) }
    },
    close: () => gateway.close(),
  }
}

function withTrigger(inputs: ServeInputs, percent: string | undefined): ServeInputs {
  if (percent === undefined) return inputs
  const layer = inputs.operator as Parameters<typeof withCompactionTrigger>[0] | undefined
  if (layer === undefined) throw new UsageError('--compaction-trigger needs an operator layer')
  try {
    return { ...inputs, operator: withCompactionTrigger(layer, percent) }
  } catch (error) {
    throw new UsageError(`--compaction-trigger: ${(error as Error).message}`)
  }
}

/** The release distribution and, after its rows, the rows only the lab assembly has. */
function withLabRows(inputs: ServeInputs, examiner: string | undefined): ServeInputs {
  const counted = withStatementReadings(inputs)
  const distribution = counted.distribution as { rows?: readonly unknown[] }
  const always = [LAB_PROGRAMS_ROW, LAB_READINGS_ROW]
  const lab = examiner === undefined ? always : [...always, LAB_EXAMINER_ROW]
  return {
    ...counted,
    distribution: { ...distribution, rows: [...(distribution.rows ?? []), ...lab] },
  }
}

const LAB_TOPIC = 'lab'
const CHILD_SETTING = 'OMNE_LAB_CHILD'

type ChildSetting = Readonly<{
  wall: number
  at: number
  speed: number
  examiner?: string
  placeable?: Readonly<Record<string, string>>
  queued?: Readonly<Record<string, number>>
}>

function queuedOf(given: readonly string[] | undefined): Readonly<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const each of given ?? []) {
    const [worker = '', count = ''] = each.split('=')
    const more = Number(count)
    if (worker === '' || !Number.isSafeInteger(more) || more < 0)
      throw new UsageError('--simulate-queued takes <worker-n>=<count>')
    out[worker] = more
  }
  return out
}

const EXECUTIONS = ['pure', 'pty', 'host-files'] as const

function placeableOf(given: readonly string[] | undefined): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const each of given ?? []) {
    const [tool = '', execution = ''] = each.split('=')
    if (tool === '' || !(EXECUTIONS as readonly string[]).includes(execution))
      throw new UsageError('--declare-placement takes <tool>=<pure|pty|host-files>')
    out[tool] = execution
  }
  return out
}

const pluginsOf = (counted: ReadingsSource, examiner: string | undefined) => ({
  [LAB_PROGRAMS_ROW.plugin]: labProgramsRow,
  [LAB_READINGS_ROW.plugin]: labReadingsRow(counted),
  ...(examiner === undefined ? {} : { [LAB_EXAMINER_ROW.plugin]: labExaminerRow(examiner) }),
})

/** One process of a lab daemon: it keeps the daemon's time and answers the control lines passed on. */
async function serveChild(values: ServeValues, dir: string): Promise<number> {
  const text = process.env[CHILD_SETTING]
  if (text === undefined) throw new UsageError('--role is for the processes a lab daemon starts')
  const setting = JSON.parse(text) as ChildSetting
  for (const [tool, execution] of Object.entries(setting.placeable ?? {}))
    slotStandings.declares(tool, { resources: [], execution: execution as 'pure' })
  for (const [worker, more] of Object.entries(setting.queued ?? {}))
    slotStandings.simulates(worker, more)
  const since = hostTime().source.now() - setting.at
  const clock = createLabClock({ wall: setting.wall + since * setting.speed, speed: setting.speed })
  const counted: ReadingsSource = { read: null }
  const answering = answerParent(LAB_TOPIC, (asking, tell) => {
    const line = String((asking as { line?: unknown } | null)?.line ?? '')
    tell(line === 'readings' ? storageLine(counted) : { kind: 'lab-time', ...answer(clock, line) })
    return Promise.resolve()
  })
  try {
    return await serveUntilStopped(await serveInputs({ ...values, 'state-root': dir }), false, {
      time: { source: clock.source, protocol: PROTOCOL },
      instance: 'lab',
      visibility: labVisibility,
      extraPlugins: pluginsOf(counted, setting.examiner),
    })
  } finally {
    await answering.close()
  }
}

async function serve(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({ args: [...argv], allowPositionals: true, options: LAB_OPTIONS })
  const dir = labStateDir(values['state-root'])
  if (!claimed(dir)) return 3
  const {
    'model-script': script,
    'examiner-model': examiner,
    'compaction-trigger': trigger,
    'no-step-readings': unread,
    'declare-placement': declared,
    'simulate-queued': simulated,
    skip: skipText,
    speed: speedText,
    ...given
  } = values
  if (given.role !== undefined) return serveChild(given, dir)
  const skip = skipText === undefined ? 0 : parseDuration(skipText)
  if (skip === undefined) throw new UsageError('--skip takes a duration such as 90s, 15m, 3h or 2d')
  const speed = speedText === undefined ? undefined : Number(speedText)
  if (speed !== undefined && !(speed > 0)) throw new UsageError('--speed takes a positive factor')
  const placeable = placeableOf(declared)
  const queued = queuedOf(simulated)
  const saved = readSavedTime(dir) ?? { wall: hostTime().source.now(), speed: 1 }
  const clock = createLabClock({ wall: saved.wall + skip, speed: speed ?? saved.speed })
  const persist = () => {
    saveTime(dir, { wall: clock.time.source.now(), speed: clock.speed() })
    const setting: ChildSetting = {
      wall: clock.time.source.now(),
      at: hostTime().source.now(),
      speed: clock.speed(),
      ...(examiner === undefined ? {} : { examiner }),
      placeable,
      queued,
    }
    process.env[CHILD_SETTING] = JSON.stringify(setting)
  }
  persist()
  const stopPersisting = every(hostTime().source, 1000, persist, { background: true })
  const control = createInterface({ input: process.stdin, terminal: false })
  const counted: ReadingsSource = { read: null }
  let ask: AskChild | undefined
  let workers = 1
  const askLab = (role: 'storage' | 'worker', line: string, slot?: number) =>
    (ask as AskChild)(role, LAB_TOPIC, { line }, slot).then(lines => lines[0])
  const readings = async () => {
    if (ask === undefined) return storageLine(counted)
    const slots = Array.from({ length: workers }, (_, index) => index + 1)
    return everyStorage(
      await Promise.all([
        askLab('storage', 'readings'),
        ...slots.map(slot => askLab('worker', 'readings', slot)),
      ]),
    )
  }
  const onLine = async (line: string): Promise<void> => {
    if (line === '') return
    if (line === 'readings') return void recordWriter(await readings())
    if (line === 'entry-kinds') return void recordWriter(entryKindsLine())
    const reply = { kind: 'lab-time', ...answer(clock, line) }
    persist()
    if (ask === undefined) return void recordWriter(reply)
    await askLab('storage', line)
    const told = []
    for (let slot = 1; slot <= workers; slot += 1) told.push(await askLab('worker', line, slot))
    recordWriter(told[0] ?? reply)
  }
  let lines = Promise.resolve()
  control.on('line', line => {
    lines = lines
      .then(() => onLine(line.trim()))
      .catch((error: unknown) =>
        recordWriter({ kind: 'lab-time', ok: false, error: String(error) }),
      )
  })
  recordWriter({ kind: 'lab-time', ok: true, command: 'start', ...readingOf(clock), fired: 0 })
  const carried = stepReadings(unread !== true, async () => {
    const told = (await readings()) as { ok?: boolean; storage?: StorageReadings }
    return told.ok === true && told.storage !== undefined ? told.storage : null
  })
  const model = await labModel(script, carried)
  try {
    const inputs = withTrigger(
      model.route(await serveInputs({ ...given, 'state-root': dir })),
      trigger,
    )
    const stop = values['stop-on-stdin-close'] === true
    const daemon = declaredProfile(inputs.distribution) === 'daemon'
    return await serveUntilStopped(withLabRows(inputs, examiner), stop, {
      time: { source: clock.source, protocol: PROTOCOL },
      instance: 'lab',
      visibility: labVisibility,
      extraPlugins: pluginsOf(counted, examiner),
      ...(daemon
        ? {
            children: (asker: AskChild, count: number) => {
              ask = asker
              workers = count
            },
          }
        : {}),
    })
  } finally {
    await model.close()
    control.close()
    stopPersisting()
    persist()
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const command = argv[0]
  try {
    if (command === 'setup') return claimed(labStateDir(undefined)) ? await setupCommand(argv) : 3
    if (command === 'serve') return await serve(argv.slice(1))
    throw new UsageError(`expected setup or serve, got ${command ?? 'nothing'}`)
  } catch (error) {
    if (error instanceof NotSetUpError) {
      process.stderr.write(
        `lab: not set up: ${error.message}\nRun \`harness-server-lab setup\` first.\n`,
      )
      return 2
    }
    if (
      error instanceof UsageError ||
      String((error as { code?: unknown }).code).startsWith('ERR_PARSE_ARGS')
    ) {
      process.stderr.write(`lab: ${(error as Error).message}\n${USAGE}\n`)
      return 2
    }
    process.stderr.write(
      `lab: internal error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    )
    return 1
  }
}

await endProcess(await main(process.argv.slice(2)))
