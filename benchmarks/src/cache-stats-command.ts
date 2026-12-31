import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isUnknown, readResult, type Result } from '@omne-harness/perf-harness'
import { apartIn } from './suites/cache.ts'
import {
  journeysCompared,
  journeysPage,
  runOf,
  unlike,
  type JourneyReference,
  type JourneyRun,
} from './suites/cache-journeys.ts'
import { comparedPage, fewPage, pageOf } from './suites/cache-stats-report.ts'
import { sessionsOf, type SessionCounts } from './suites/cache-stats.ts'

type Io = Readonly<{ out: (line: string) => void; err: (line: string) => void }>

/** The sessions of one tier as the repository keeps them for later versions to be compared with. */
export type SessionsReference = Readonly<{
  schema: 1
  tier: string
  commit: string
  workload: string
  sessions: readonly SessionCounts[]
}>

const SUITE = 'cache'
const COMMIT_SHOWN = 10
const WRITES = '--write-reference'
const USAGE = [
  'usage: perf cache-stats <result directory> [<base result directory>] [--write-reference]',
  '       perf cache-stats --journeys <journey directory>... [--against <journey directory>...] [--write-reference]',
  '       perf cache-stats --few <what was repeated> <share>...',
  'With no base given, the base is what the repository keeps: the sessions of that tier, or the walks of the journey.',
  '--write-reference keeps what was given as that base from now on. It gates nothing.',
].join('\n')

export const sessionsFile = (references: string, tier: string): string =>
  join(references, `cache-${tier}.json`)
export const journeysFile = (references: string): string => join(references, 'cache-journey.json')

type Side = Readonly<{ label: string; sessions: readonly SessionCounts[] }>

function resultOf(directory: string): Result | string {
  const read = readResult(directory)
  if ('state' in read) return read.reason
  return read.suite === SUITE
    ? read
    : `${directory} holds a result of ${read.suite}, not of ${SUITE}`
}

function sideOf(result: Result, directory: string): Side {
  const { commit, dirty } = result.environment.subject
  const at = isUnknown(commit) ? 'an unknown commit' : commit.slice(0, COMMIT_SHOWN)
  return {
    label: `${result.tier} at ${at}${dirty === false ? '' : ' with changes not committed'} (${directory})`,
    sessions: sessionsOf(result.readings),
  }
}

/** The sessions kept for the tier of a result as a base, or why they are none: those of another workload are other sessions. */
function keptSide(read: Result, references: string): Side | string {
  const file = sessionsFile(references, read.tier)
  if (!existsSync(file))
    return `No sessions are kept for the tier ${read.tier}: nothing to compare with.`
  const kept = JSON.parse(readFileSync(file, 'utf8')) as SessionsReference
  if (kept.workload !== read.ids.workload)
    return `The sessions kept for the tier ${read.tier} are of another workload (${kept.workload}, this result ${read.ids.workload}): not compared.`
  return {
    label: `the sessions kept, measured at ${kept.commit.slice(0, COMMIT_SHOWN)}`,
    sessions: kept.sessions,
  }
}

/** Keeps the sessions of a result; one of a tree with changes not committed is the reading of no version, and one whose books do not agree is no measurement. */
function keepSessions(read: Result, references: string, io: Io): number {
  const { commit, dirty } = read.environment.subject
  if (isUnknown(commit) || dirty !== false)
    return refused(io, 'not kept: the result is of no clean commit')
  const apart = apartIn(read.gates)
  if (apart.length > 0)
    return refused(io, `not kept: the two books do not agree for ${apart.join(', ')}`)
  const kept: SessionsReference = {
    schema: 1,
    tier: read.tier,
    commit,
    workload: read.ids.workload,
    sessions: sessionsOf(read.readings),
  }
  return written(sessionsFile(references, read.tier), kept, references, io)
}

function written(file: string, kept: unknown, references: string, io: Io): number {
  mkdirSync(references, { recursive: true })
  writeFileSync(file, `${JSON.stringify(kept, null, 2)}\n`)
  io.out(`Reference: ${file}`)
  return 0
}

function results(args: readonly string[], io: Io, references: string): number {
  const [directory, against, ...rest] = args.filter(arg => arg !== WRITES)
  if (directory === undefined || rest.length > 0) return misused(io)
  const read = resultOf(directory)
  if (typeof read === 'string') return refused(io, read)
  const candidate = sideOf(read, directory)
  const other = against === undefined ? null : resultOf(against)
  if (typeof other === 'string') return refused(io, other)
  const base = other === null ? keptSide(read, references) : sideOf(other, against as string)
  if (typeof base === 'string') {
    io.out(pageOf(candidate.sessions, candidate.label))
    io.out(`- ${base}`)
  } else {
    io.out(pageOf(base.sessions, `Base: ${base.label}`))
    io.out(pageOf(candidate.sessions, `Candidate: ${candidate.label}`))
    io.out(comparedPage(base.sessions, candidate.sessions))
  }
  return args.includes(WRITES) ? keepSessions(read, references, io) : 0
}

function runsOf(directories: readonly string[]): readonly JourneyRun[] | string {
  const runs: JourneyRun[] = []
  for (const directory of directories) {
    const run = runOf(directory)
    if ('refused' in run) return run.refused
    runs.push(run)
  }
  return runs
}

const keptRuns = (file: string): readonly JourneyRun[] | null =>
  existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as JourneyReference).runs : null

function journeys(args: readonly string[], io: Io, references: string): number {
  const given = args.filter(arg => arg !== WRITES)
  const split = given.indexOf('--against')
  const [walked, against] =
    split === -1 ? [given, null] : [given.slice(0, split), given.slice(split + 1)]
  const named = [...walked, ...(against ?? [])]
  if (walked.length === 0 || against?.length === 0 || named.some(arg => arg.startsWith('--')))
    return misused(io)
  const candidate = runsOf(walked)
  if (typeof candidate === 'string') return refused(io, candidate)
  const base = against === null ? keptRuns(journeysFile(references)) : runsOf(against)
  if (typeof base === 'string') return refused(io, base)
  if (base === null) io.out(journeysPage('The journeys', candidate))
  else {
    io.out(journeysPage(against === null ? 'Base, the walks kept' : 'Base', base))
    io.out(journeysPage('Candidate', candidate))
    io.out(journeysCompared(base, candidate))
  }
  if (!args.includes(WRITES)) return 0
  const apart = candidate.length < 2 ? 'one walk gives no interval' : unlike(candidate, [])
  if (apart !== null) return refused(io, `not kept: ${apart}`)
  const kept: JourneyReference = { schema: 1, runs: candidate }
  return written(journeysFile(references), kept, references, io)
}

function few(args: readonly string[], io: Io): number {
  const [label, ...rest] = args
  const values = rest.map(Number)
  if (label === undefined || values.length === 0) return misused(io)
  if (values.some(value => !(value >= 0 && value <= 1)))
    return refused(io, 'each repetition is a share between 0 and 1')
  io.out(fewPage(label, values))
  return 0
}

const misused = (io: Io): number => refused(io, USAGE)
const refused = (io: Io, why: string): number => {
  io.err(why)
  return 2
}

/** The statistics of the cache suite: of one result, of two on the same sessions, or of the walks of the real journey. `references` is where the repository keeps the bases. */
export function cacheStatsCommand(args: readonly string[], io: Io, references: string): number {
  if (args[0] === '--journeys') return journeys(args.slice(1), io, references)
  if (args[0] === '--few') return few(args.slice(1), io)
  return args.some(arg => arg.startsWith('--') && arg !== WRITES)
    ? misused(io)
    : results(args, io, references)
}
