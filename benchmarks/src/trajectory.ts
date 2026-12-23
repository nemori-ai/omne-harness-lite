import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Place as Location } from '@omne-harness/perf-harness'
import { clientOf } from './driver/client.ts'
import { firstFrame, keepObserving } from './driver/observe.ts'
import { startLab, type Lab, type Readings, type StepLine } from './driver/lab.ts'
import { until } from './driver/process.ts'
import {
  filled,
  followMark,
  followScriptOf,
  inputOf,
  roundMark,
  scriptOf,
  type Place,
  type RoundShape,
  type Script,
} from './script.ts'

export type Step = Readonly<{
  round: number
  step: number
  reads: number
  commits: number
  commitBytes: number
  requestBytes: number
  homeBytes: number
  otherRequests: number
  othersBefore?: number
  wallMs: number
  gatewayMs?: number
  syncs?: number
  byHandler: Readonly<Record<string, number>>
  byParticipant: Readonly<Record<string, number>>
  byParticipantBytes?: Readonly<Record<string, number>>
  byStatement?: Readonly<Record<string, StatementCost>>
}>

export type StatementCost = Readonly<{
  executed: number
  micros: number
  rows: number
  changes: number
  fullscanSteps: number
  vmSteps: number
  writtenBytes: number
}>

export type Opening = Readonly<{
  round: number
  cold: boolean
  wallMs?: number
  otherRequests: number
  compactions: number
  reads: number
  commits: number
  commitBytes: number
  requestBytes: number
  homeBytes: number
  byHandler: Readonly<Record<string, number>>
}>

export type RoundEnd = Readonly<{
  round: number
  wallMs: number
  residentBytes: number | null
  stateBytes: number
}>

export type Trajectory = Readonly<{
  steps: readonly Step[]
  openings: readonly Opening[]
  watchings: readonly Watching[]
  rounds: readonly RoundEnd[]
  digests: readonly string[]
  kinds: Readonly<Record<string, number>>
  entryKinds: readonly string[]
  startupMs?: readonly number[]
  wallMs: number
  processorMs: number | null
  requests: number
  session: string
  others: number
  frames?: number
  profiled?: Profiled
}>

export type Profiled = Readonly<{ startedMs: number; marks: readonly number[] }>

const OWNED: readonly (readonly [string, RegExp])[] = [
  ['tenant', /^tenant\/[^/]+\/[^/]+$/u],
  ['session', /^session\/[^/]+$/u],
  ['slot', /^slot\/.+$/u],
]

function domainNames(readings: Readings): ReadonlyMap<string, string> {
  const names = new Map<string, string>()
  const seen = new Map<string, number>()
  const all = [...readings.reads, ...readings.commits, ...readings.participants]
  for (const { domain } of all) {
    const kind = OWNED.find(([, shape]) => shape.test(domain))?.[0]
    if (kind === undefined || names.has(domain)) continue
    const place = (seen.get(kind) ?? 0) + 1
    seen.set(kind, place)
    names.set(domain, `${kind}-${String(place)}`)
  }
  return names
}

type Flat = Readonly<{
  reads: number
  commits: number
  bytes: number
  syncs: number
  handlers: Readonly<Record<string, number>>
  participants: Readonly<Record<string, number>>
  participantBytes: Readonly<Record<string, number>> | null
  statements: ReadonlyMap<string, StatementCost> | null
}>

function flat(readings: Readings, names: ReadonlyMap<string, string>): Flat {
  const named = (domain: string): string => names.get(domain) ?? domain
  const handlers: Record<string, number> = {}
  for (const item of readings.reads) handlers[`${named(item.domain)}/${item.handler}`] = item.read
  const participants: Record<string, number> = {}
  const participantBytes: Record<string, number> = {}
  for (const item of readings.participants) {
    participants[`${named(item.domain)}/${item.participant}`] = item.committed
    if (item.bytes !== undefined)
      participantBytes[`${named(item.domain)}/${item.participant}`] = item.bytes
  }
  const statements =
    readings.statements === undefined
      ? null
      : new Map(
          readings.statements.map(item => [
            `${named(item.domain)}/${item.owner}/${item.sql}`,
            {
              executed: item.executed,
              micros: item.micros,
              rows: item.rows,
              changes: item.changes,
              fullscanSteps: item.fullscanSteps,
              vmSteps: item.vmSteps,
              writtenBytes: item.writtenBytes ?? 0,
            },
          ]),
        )
  return {
    participantBytes: readings.participants.some(item => item.bytes !== undefined)
      ? participantBytes
      : null,
    statements,
    reads: readings.reads.reduce((sum, item) => sum + item.read, 0),
    commits: readings.commits.reduce((sum, item) => sum + item.committed, 0),
    bytes: readings.commits.reduce((sum, item) => sum + item.bytes, 0),
    syncs: (readings.syncs ?? []).reduce((sum, item) => sum + item.synced, 0),
    handlers,
    participants,
  }
}

function gained(before: Readonly<Record<string, number>>, after: Readonly<Record<string, number>>) {
  const out: Record<string, number> = {}
  for (const key of Object.keys(after).sort()) {
    const more = (after[key] ?? 0) - (before[key] ?? 0)
    if (more !== 0) out[key] = more
  }
  return out
}

const ZERO: StatementCost = {
  executed: 0,
  micros: 0,
  rows: 0,
  changes: 0,
  fullscanSteps: 0,
  vmSteps: 0,
  writtenBytes: 0,
}

function statementsGained(
  before: ReadonlyMap<string, StatementCost> | null,
  after: ReadonlyMap<string, StatementCost>,
): Record<string, StatementCost> {
  const out: Record<string, StatementCost> = {}
  for (const key of [...after.keys()].sort()) {
    const b = after.get(key) ?? ZERO
    const a = before?.get(key) ?? ZERO
    if (b.executed === a.executed) continue
    out[key] = {
      executed: b.executed - a.executed,
      micros: b.micros - a.micros,
      rows: b.rows - a.rows,
      changes: b.changes - a.changes,
      fullscanSteps: b.fullscanSteps - a.fullscanSteps,
      vmSteps: b.vmSteps - a.vmSteps,
      writtenBytes: b.writtenBytes - a.writtenBytes,
    }
  }
  return out
}

const costsOf = (a: Flat, b: Flat): Pick<Step, 'byParticipantBytes' | 'byStatement'> => ({
  ...(b.participantBytes === null
    ? {}
    : { byParticipantBytes: gained(a.participantBytes ?? {}, b.participantBytes) }),
  ...(b.statements === null ? {} : { byStatement: statementsGained(a.statements, b.statements) }),
})

type Open = Readonly<{ line: StepLine; place: Place; others: number; before: number }>

export type Places = readonly (Place | null)[]
export type Placing = Places | ((line: number) => Places)

const gatewayMsOf = (from: StepLine, to: StepLine): Readonly<{ gatewayMs?: number }> =>
  from.gatewayMs === undefined || to.gatewayMs === undefined
    ? {}
    : { gatewayMs: to.gatewayMs - from.gatewayMs }

export function stepsOf(lines: readonly StepLine[], placing: Placing, othersBefore = 0): Step[] {
  const names = domainNames(
    lines.at(-1)?.storage ?? { reads: [], commits: [], participants: [], queries: [] },
  )
  const placesAt = typeof placing === 'function' ? placing : () => placing
  const placed = lines.map((line, index) => ({
    line,
    place: line.step === null ? undefined : (placesAt(index)[line.step] ?? undefined),
  }))
  const steps: Step[] = []
  let open = null as Open | null
  let others = othersBefore
  for (const { line, place } of placed) {
    if (place === undefined) {
      others += 1
      if (open !== null) open = { ...open, others: open.others + 1 }
      continue
    }
    if (open !== null && typeof open.place.step === 'number') {
      const a = flat(open.line.storage, names)
      const b = flat(line.storage, names)
      steps.push({
        round: open.place.round,
        step: open.place.step,
        reads: b.reads - a.reads,
        commits: b.commits - a.commits,
        commitBytes: b.bytes - a.bytes,
        requestBytes: line.requestBytes,
        homeBytes: line.homeBytes,
        otherRequests: open.others,
        othersBefore: open.before,
        wallMs: line.receivedMs - open.line.receivedMs,
        ...gatewayMsOf(open.line, line),
        syncs: b.syncs - a.syncs,
        byHandler: gained(a.handlers, b.handlers),
        byParticipant: gained(a.participants, b.participants),
        ...costsOf(a, b),
      })
    }
    open = { line, place, others: 0, before: others }
  }
  return steps
}

export const othersIn = (lines: readonly StepLine[], placing: Placing): number => {
  const placesAt = typeof placing === 'function' ? placing : () => placing
  return lines.filter(
    (line, index) => line.step === null || (placesAt(index)[line.step] ?? null) === null,
  ).length
}

const ENTRY = /^#\d+ ([a-z_.-]+): (.*)$/u
const CALL = /^\[tool (?:call \S+|result) (\S+?)\]/u

const REPORT = /^This is background call /u

/**
 * Whether a session took the report of every session it dispatched: each was delivered to the model, and no run
 * is going on. Several reports may be taken by one run, and one that comes while a round runs by that round.
 */
export function reportsTaken(history: string, dispatched: number): boolean {
  let [delivered, started, ended] = [0, 0, 0]
  for (const line of history.split('\n')) {
    const [, kind = '', rest = ''] = ENTRY.exec(line) ?? []
    if (kind === 'message.delivered' && REPORT.test(rest)) delivered += 1
    if (kind === 'run.started') started += 1
    if (kind === 'run.terminal') ended += 1
  }
  return delivered >= dispatched && started <= ended
}

/** How many compactions the session took, as the history shows them: each is one message.compaction entry. */
export function compactionsIn(history: string): number {
  let count = 0
  for (const line of history.split('\n')) {
    const kind = ENTRY.exec(line)?.[1]
    if (kind === 'message.compaction') count += 1
  }
  return count
}

/** The requests of a session, counted from 0, before each of which its history was compacted: every request answered leaves one message.assistant entry. */
export function compactedIn(history: string): readonly number[] {
  const compacted = new Set<number>()
  let answered = 0
  for (const line of history.split('\n')) {
    const kind = ENTRY.exec(line)?.[1]
    if (kind === 'message.assistant') answered += 1
    if (kind === 'message.compaction') compacted.add(answered)
  }
  return [...compacted]
}

export function digestsOf(
  history: string,
): Readonly<{ digests: string[]; kinds: Record<string, number> }> {
  const digests: string[] = []
  const kinds: Record<string, number> = {}
  for (const line of history.split('\n')) {
    const entry = ENTRY.exec(line)
    if (entry === null) continue
    const [, kind = '', rest = ''] = entry
    kinds[kind] = (kinds[kind] ?? 0) + 1
    const said = kind === 'message.user' ? rest : (CALL.exec(rest)?.[1] ?? '')
    digests.push(createHash('sha256').update(`${kind}\n${said}`).digest('hex').slice(0, 16))
  }
  return { digests: digests.sort(), kinds }
}

const ROUND_MS = 900_000
const STALL_MS = 30_000

async function roundEnded(
  round: number,
  ends: () => number,
  requests: () => number,
  client: ReturnType<typeof clientOf>,
  session: string,
  input: string,
): Promise<void> {
  let seen = requests()
  let moved = Date.now()
  await until(
    async () => {
      if (ends() >= round) return true
      if (requests() !== seen) {
        seen = requests()
        moved = Date.now()
      }
      if (Date.now() - moved < STALL_MS) return undefined
      moved = Date.now()
      const history = await client.history(session)
      if ((history.match(/run\.terminal: /gu)?.length ?? 0) < round) return undefined
      const diagnostics = await client.omne(['read-session-diagnostics', '--session', session])
      const reason = /^\s*reason: (.+)$/mu.exec(diagnostics.stdout)?.[1] ?? 'no reason was given'
      throw new Error(`round ${String(round)} ended before the script did: ${reason}`)
    },
    `the last request of round ${String(round)}`,
    ROUND_MS,
  )
  await client.answered(session, input, ROUND_MS)
}

export type Setup = Readonly<{
  files?: Readonly<Record<string, number>>
  compactionTrigger?: string
  rules?: readonly object[]
  restartBefore?: readonly number[]
  watchAfter?: readonly number[]
  profileTo?: string
  follow?: boolean
  resume?: Readonly<{ session: string; firstRound: number; othersBefore: number }>
  history?: boolean
  observe?: boolean
}>

export type Watching = Readonly<{
  round: number
  wallMs?: number
  reads: number
  commits: number
  commitBytes: number
  requestBytes: number
  homeBytes: number
  byHandler: Readonly<Record<string, number>>
  byParticipant: Readonly<Record<string, number>>
}>

const WATCHES = 5
const NO_REQUEST = { requestBytes: 0, homeBytes: 0 }
const SETTLE_MS = 500
const SETTLE_LIMIT_MS = 60_000

async function settled(lab: Lab): Promise<void> {
  const commits = async (): Promise<number> =>
    (await lab.readings()).commits.reduce((sum, item) => sum + item.committed, 0)
  let last = await commits()
  await until(
    async () => {
      await new Promise(done => setTimeout(done, SETTLE_MS))
      const now = await commits()
      if (now === last) return true
      last = now
      return undefined
    },
    'the server to stop committing after the round',
    SETTLE_LIMIT_MS,
  )
}

async function watchingsOf(
  lab: Lab,
  round: number,
  request: Readonly<{ requestBytes: number; homeBytes: number }>,
  open: () => Promise<string>,
): Promise<Watching[]> {
  const taken: Watching[] = []
  await settled(lab)
  for (let index = 0; index < WATCHES; index += 1) {
    const before = await lab.readings()
    const from = performance.now()
    const kind = await open()
    const wallMs = performance.now() - from
    if (kind !== 'state') throw new Error(`the first frame of an observation was ${kind}`)
    const after = await lab.readings()
    const names = domainNames(after)
    const a = flat(before, names)
    const b = flat(after, names)
    taken.push({
      round,
      wallMs,
      reads: b.reads - a.reads,
      commits: b.commits - a.commits,
      commitBytes: b.bytes - a.bytes,
      requestBytes: request.requestBytes,
      homeBytes: request.homeBytes,
      byHandler: gained(a.handlers, b.handlers),
      byParticipant: gained(a.participants, b.participants),
    })
  }
  return taken
}

const PDF_HEAD = '%PDF-1.4\n'
const PDF_TAIL = '\n%%EOF\n'

const documentOf = (bytes: number): string =>
  `${PDF_HEAD}${filled(bytes - PDF_HEAD.length - PDF_TAIL.length).replaceAll('\n', '\n%')}${PDF_TAIL}`.slice(
    0,
    bytes,
  )

function attachmentOf(place: Location, round: number, shape: RoundShape): string[] {
  if (shape.attachBytes === undefined) return []
  const file = join(place.dataDirectory, `attached-${String(round)}.pdf`)
  writeFileSync(file, documentOf(shape.attachBytes))
  return [file]
}

function openingOf(
  round: number,
  cold: boolean,
  compactions: number,
  sentMs: number,
  before: Readonly<{ readings: Readings }>,
  lines: readonly StepLine[],
  places: Places,
): Opening {
  const at = lines.findIndex(line => line.step !== null && places[line.step]?.round === round)
  const first = lines[at]
  if (first === undefined) throw new Error(`round ${String(round)} made no model request`)
  const names = domainNames(first.storage)
  const a = flat(before.readings, names)
  const b = flat(first.storage, names)
  return {
    round,
    cold,
    ...(sentMs === undefined ? {} : { wallMs: first.receivedMs - sentMs }),
    otherRequests: at,
    compactions,
    reads: b.reads - a.reads,
    commits: b.commits - a.commits,
    commitBytes: b.bytes - a.bytes,
    requestBytes: first.requestBytes,
    homeBytes: first.homeBytes,
    byHandler: gained(a.handlers, b.handlers),
  }
}

export async function runRounds(
  place: Location,
  rounds: readonly RoundShape[],
  setup: Setup = {},
): Promise<Trajectory> {
  const firstRound = setup.resume?.firstRound ?? 1
  const whole = setup.follow === true ? undefined : scriptOf(rounds, setup.rules)
  const scriptedFor = (index: number): Script =>
    whole ?? followScriptOf(firstRound + index, rounds[index] ?? { steps: [] }, setup.rules)
  let tables: Readonly<{ from: number; places: Places }>[] = []
  const startupMs: number[] = []
  const placesAt = (line: number): Places =>
    tables.findLast(table => table.from <= line)?.places ?? []
  const start = async (): Promise<Lab> => {
    const started = await startLab({
      root: place.root,
      directory: place.dataDirectory,
      script: scriptedFor(0).script,
      ...(setup.files === undefined ? {} : { files: setup.files }),
      ...(setup.compactionTrigger === undefined
        ? {}
        : { compactionTrigger: setup.compactionTrigger }),
      ...(setup.profileTo === undefined ? {} : { profileTo: setup.profileTo }),
    })
    tables = whole === undefined ? [] : [{ from: 0, places: whole.places }]
    startupMs.push(started.readyMs)
    return started
  }
  let lab = await start()
  const startedMs = lab.startedMs
  const marks: number[] = []
  const steps: Step[] = []
  const openings: Opening[] = []
  const ends: RoundEnd[] = []
  const watchings: Watching[] = []
  let processorMs: number | null = 0
  let requests = 0
  let others = setup.resume?.othersBefore ?? 0
  const close = async (): Promise<void> => {
    const unanswered = lab.steps().filter(line => line.step === null).length
    if (unanswered > 0)
      throw new Error(
        `${String(unanswered)} model requests found no step of the script: the trajectory is not the one asked for`,
      )
    const used = lab.processorMs()
    processorMs = processorMs === null || used === null ? null : processorMs + used
    requests += lab.steps().length
    steps.push(...stepsOf(lab.steps(), placesAt, others))
    others += othersIn(lab.steps(), placesAt)
    await lab.stop()
  }
  try {
    const client = clientOf({
      root: place.root,
      directory: place.dataDirectory,
      server: lab.server,
    })
    const session = setup.resume?.session ?? (await client.session())
    const observing =
      setup.observe === true
        ? keepObserving({ directory: place.dataDirectory, server: lab.server, session })
        : null
    const from = process.hrtime.bigint()
    const compactionsNow = async () =>
      setup.history === false ? 0 : compactionsIn(await client.history(session))
    let compactions = await compactionsNow()
    for (const [index, shape] of rounds.entries()) {
      const round = firstRound + index
      const cold = setup.restartBefore?.includes(round) === true
      if (cold) {
        await close()
        lab = await start()
      }
      const current = lab
      const opened = current.steps().length
      const { places } = scriptedFor(index)
      if (whole === undefined) {
        current.script(scriptedFor(index).script)
        tables.push({ from: opened, places })
      }
      const before = { readings: await current.readings() }
      const ofRound = (): readonly StepLine[] => current.steps().slice(opened)
      const ended = (): number =>
        ofRound().some(line => {
          const at = line.step === null ? undefined : places[line.step]
          return at?.round === round && at.step === 'end'
        })
          ? round
          : round - 1
      const sent = process.hrtime.bigint()
      const sentMs = performance.now()
      marks.push(Date.now())
      const input = await client.send(
        session,
        inputOf(round, shape, whole === undefined ? followMark : roundMark),
        attachmentOf(place, round, shape),
      )
      await roundEnded(round, ended, () => current.steps().length, client, session, input)
      ends.push({
        round,
        wallMs: Number(process.hrtime.bigint() - sent) / 1e6,
        residentBytes: current.residentBytes(),
        stateBytes: current.stateBytes(),
      })
      const took = await compactionsNow()
      openings.push(openingOf(round, cold, took - compactions, sentMs, before, ofRound(), places))
      compactions = took
      if (setup.watchAfter?.includes(round) === true)
        watchings.push(
          ...(await watchingsOf(current, round, current.steps().at(-1) ?? NO_REQUEST, () =>
            firstFrame({ directory: place.dataDirectory, server: current.server, session }),
          )),
        )
    }
    const wallMs = Number(process.hrtime.bigint() - from) / 1e6
    marks.push(Date.now())
    const frames = observing === null ? null : await observing.stop()
    const history = setup.history === false ? '' : await client.history(session)
    const entryKinds = await lab.entryKinds()
    await close()
    const expected = rounds.reduce((sum, shape) => sum + shape.steps.length, 0)
    if (steps.length !== expected)
      throw new Error(
        `the trajectory left ${String(steps.length)} steps, the script holds ${String(expected)}`,
      )
    return {
      steps,
      openings,
      watchings,
      rounds: ends,
      ...digestsOf(history),
      entryKinds,
      startupMs,
      wallMs,
      processorMs,
      requests,
      session,
      others,
      ...(frames === null ? {} : { frames }),
      ...(setup.profileTo === undefined ? {} : { profiled: { startedMs, marks } }),
    }
  } catch (error) {
    await lab.stop()
    throw error
  }
}
