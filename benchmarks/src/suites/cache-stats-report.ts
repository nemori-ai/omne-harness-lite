/**
 * The statistics of one result of the cache suite, or of two on the same sessions, as a page to read.
 * usage: node --experimental-strip-types benchmarks/src/suites/cache-stats-report.ts <result.json> [<candidate result.json>]
 *        … cache-stats-report.ts --few <what was repeated> <share> <share> …   (a handful of repetitions, each a share between 0 and 1)
 */
import { readFileSync } from 'node:fs'
import { AXES, AXIS_NAMES } from './cache-space.ts'
import {
  efficiencyOf,
  fewOf,
  pairedOf,
  sessionsFor,
  sessionsOf,
  summaryOf,
  upperBound,
  type SessionCounts,
  type Summary,
} from './cache-stats.ts'

type Result = Readonly<{
  tier?: string
  environment?: Readonly<{ subject?: Readonly<{ commit?: string; dirty?: boolean }> }>
  readings: readonly Readonly<{ name: string; kind: string; value: number }>[]
}>

const share = (value: number): string => `${(value * 100).toFixed(1)}%`
const points = (value: number): string => `${value >= 0 ? '+' : ''}${(value * 100).toFixed(2)}`
const interval = (summary: Summary): string =>
  summary.interval === null
    ? 'no interval under two sessions'
    : `${share(summary.interval.low)} to ${share(summary.interval.high)}`

/** The sessions that could read something, with the hit efficiency of each. */
const measured = (
  sessions: readonly SessionCounts[],
): readonly (readonly [SessionCounts, number])[] =>
  sessions.flatMap(session => {
    const efficiency = efficiencyOf(session)
    return efficiency === null ? [] : [[session, efficiency] as const]
  })

/** The values of the axes a session was made of, from its name; none for a scenario written by hand. */
function cellsOf(name: string): readonly (readonly [string, string])[] {
  const found = /^(?:space|sample \d+): ([^;]*)/u.exec(name)
  const values = found === null ? [] : (found[1] as string).split(', ')
  return values.length === AXIS_NAMES.length
    ? AXIS_NAMES.map((axis, at) => [axis, values[at] as string] as const)
    : []
}

function strata(sessions: readonly (readonly [SessionCounts, number])[]): string[] {
  const rows: string[] = []
  for (const axis of AXIS_NAMES)
    for (const value of AXES[axis]) {
      const held = sessions
        .filter(([session]) =>
          cellsOf(session.name).some(cell => cell[0] === axis && cell[1] === value),
        )
        .map(([, efficiency]) => efficiency)
      if (held.length === 0) continue
      const summary = summaryOf(held)
      rows.push(
        `| ${axis} | ${value} | ${String(summary.n)} | ${share(summary.mean)} | ${interval(summary)} | ${share(Math.min(...held))} |`,
      )
    }
  return rows
}

/** One result: how many sessions, the mean hit efficiency with its interval, what was never seen and how sure that is. */
export function pageOf(result: Result, label: string): string {
  const sessions = sessionsOf(result.readings)
  const withValue = measured(sessions)
  const summary = summaryOf(withValue.map(([, efficiency]) => efficiency))
  const unexplained = sessions.filter(session => session.unexplained > 0)
  const bound = upperBound(unexplained.length, sessions.length)
  const requests = sessions.reduce((sum, session) => sum + session.requests, 0)
  const rows = strata(withValue)
  return [
    `## ${label}`,
    '',
    `- Sessions: ${String(sessions.length)}, of ${String(requests)} requests; ${String(withValue.length)} of them could read something.`,
    `- Hit efficiency, mean over sessions: **${share(summary.mean)}**, at 95 of 100 between ${interval(summary)}; median ${share(summary.median)}, deviation ${share(summary.deviation)}.`,
    `- Sessions with a loss for no reason given: **${String(unexplained.length)} of ${String(sessions.length)}**; at 95 of 100 no more than ${share(bound)} of such sessions have one.${unexplained.length === 0 ? '' : ` They are: ${unexplained.map(session => session.name).join('; ')}.`}`,
    `- For a mean within one point either way, this deviation takes ${String(sessionsFor(summary.deviation, 0.01))} sessions; within two points, ${String(sessionsFor(summary.deviation, 0.02))}.`,
    ...(rows.length === 0
      ? []
      : [
          '',
          '| axis | value | sessions | mean | interval at 95 of 100 | lowest |',
          '| --- | --- | --- | --- | --- | --- |',
          ...rows,
        ]),
    '',
  ].join('\n')
}

/** Two results on the same sessions: the difference session by session. */
export function comparedPage(base: Result, candidate: Result): string {
  const valuesOf = (result: Result): Map<string, number> =>
    new Map(measured(sessionsOf(result.readings)).map(([session, value]) => [session.name, value]))
  const paired = pairedOf(valuesOf(base), valuesOf(candidate))
  const { difference } = paired
  const lines = [
    '## The candidate against the base, session by session',
    '',
    `- Sessions both walked: ${String(paired.n)}; only one of the two walked ${String(paired.alone.length)}.`,
  ]
  if (difference === null) return [...lines, '- Nothing to compare.', ''].join('\n')
  const between =
    difference.interval === null
      ? 'no interval under two sessions'
      : `${points(difference.interval.low)} to ${points(difference.interval.high)} points`
  return [
    ...lines,
    `- Hit efficiency, candidate less base, mean over sessions: **${points(difference.mean)} points**, at 95 of 100 between ${between}.`,
    `- The chance of a mean this far from none if the two were the same (signs flipped at random): ${paired.chance === null ? 'none' : paired.chance.toFixed(4)}.`,
    `- Verdict: **${paired.verdict}**${paired.verdict === 'no difference shown' ? ' (the interval holds nought: not written as better or worse)' : ''}.`,
    '',
  ].join('\n')
}

/** A handful of repetitions of one thing, each a share: too few to tell a difference of less than their interval. */
export function fewPage(label: string, values: readonly number[]): string {
  const few = fewOf(values)
  const each = values.map(share).join(', ')
  const between =
    few.interval === null
      ? 'no interval under two repetitions'
      : `${share(few.interval.low)} to ${share(few.interval.high)} (Student's t of ${String(few.n - 1)} degrees)`
  return [
    `## ${label}`,
    '',
    `- Repetitions: ${String(few.n)} (${each}).`,
    `- Mean: **${share(few.mean)}**, at 95 of 100 between ${between}; deviation ${share(few.deviation)}.`,
    '',
  ].join('\n')
}

const read = (file: string): Result => JSON.parse(readFileSync(file, 'utf8')) as Result
const subjectOf = (result: Result): string => {
  const subject = result.environment?.subject
  const commit = subject?.commit?.slice(0, 10) ?? 'an unknown commit'
  return subject?.dirty === true ? `${commit} with changes not committed` : commit
}
const named = (result: Result, file: string): string =>
  `${result.tier ?? 'a result'} at ${subjectOf(result)} (${file})`

if (import.meta.filename === process.argv[1]) {
  const [first, second, ...rest] = process.argv.slice(2)
  if (first === '--few' && second !== undefined && rest.length > 0) {
    const values = rest.map(Number)
    if (values.some(value => !(value >= 0 && value <= 1))) {
      console.error('each repetition is a share between 0 and 1')
      process.exit(2)
    }
    console.log(fewPage(second, values))
    process.exit(0)
  }
  if (first === undefined) {
    console.error('usage: cache-stats-report.ts <result.json> [<candidate result.json>]')
    process.exit(2)
  }
  const base = read(first)
  console.log(
    pageOf(base, second === undefined ? named(base, first) : `Base: ${named(base, first)}`),
  )
  if (second !== undefined) {
    const candidate = read(second)
    console.log(pageOf(candidate, `Candidate: ${named(candidate, second)}`))
    console.log(comparedPage(base, candidate))
  }
}
