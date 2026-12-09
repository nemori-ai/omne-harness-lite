import { writeFileSync } from 'node:fs'
import {
  isUnknown,
  judged,
  outcomeOf,
  readResult,
  type Reading,
  type Result,
} from '@omne-harness/perf-harness'

const SUITE = 'cache'
const EFFICIENCY = 'hit efficiency, '
const COST = 'relative cost in input tokens, '
const SUMS = [
  ['lost for a reason given', 'cache lost for a reason given'],
  ['lost as expired', 'cache lost as expired'],
  ['lost to the upstream', 'cache lost to the upstream'],
  ['lost for no reason given', 'cache lost for no reason given'],
  ['written', 'cache written'],
] as const
const READ = 'cache read'
const LISTED = 5
const COMMIT_SHOWN = 10

const escaped = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

type Row = Readonly<{ read: number; sums: readonly number[]; cost: number }>

const lostOf = (row: Row): number => row.sums.slice(0, 4).reduce((sum, value) => sum + value, 0)
/** Read over read and lost; nothing read and nothing lost is no efficiency. */
const efficiencyOf = (row: Row): number => row.read / (row.read + lostOf(row))

function rowsOf(readings: readonly Reading[]): ReadonlyMap<string, Row> {
  const names = readings.flatMap(reading =>
    reading.name.startsWith(EFFICIENCY) ? [reading.name.slice(EFFICIENCY.length)] : [],
  )
  const sum = (quantity: string, scenario: string): number =>
    readings
      .filter(reading => reading.name.startsWith(`${quantity}, ${scenario}, `))
      .reduce((total, reading) => total + reading.value, 0)
  return new Map(
    names.map(scenario => [
      scenario,
      {
        read: sum(READ, scenario),
        sums: SUMS.map(([, quantity]) => sum(quantity, scenario)),
        cost: readings.find(reading => reading.name === `${COST}${scenario}`)?.value ?? 0,
      },
    ]),
  )
}

const percent = (value: number): string =>
  Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : 'n/a'
const signed = (value: number): string =>
  !Number.isFinite(value)
    ? 'n/a'
    : value === 0
      ? '0.0'
      : `${value > 0 ? '+' : ''}${value.toFixed(1)}`
const whole = (value: number): string => String(Math.round(value))

/** The cells of one scenario: each quantity of the base beside that of the candidate; a side that did not walk it is empty. */
function cellsOf(base: Row | undefined, candidate: Row | undefined): readonly string[] {
  const both = base !== undefined && candidate !== undefined
  const of = (row: Row | undefined, shown: (row: Row) => string): string =>
    row === undefined ? '' : shown(row)
  return [
    of(base, row => percent(efficiencyOf(row))),
    of(candidate, row => percent(efficiencyOf(row))),
    both ? signed((efficiencyOf(candidate) - efficiencyOf(base)) * 100) : '',
    ...SUMS.flatMap((_, at) => [
      of(base, row => whole(row.sums[at] ?? 0)),
      of(candidate, row => whole(row.sums[at] ?? 0)),
    ]),
    of(base, row => whole(row.cost)),
    of(candidate, row => whole(row.cost)),
    both ? percent((candidate.cost - base.cost) / base.cost) : '',
  ]
}

const summed = (rows: readonly Row[]): Row => ({
  read: rows.reduce((sum, row) => sum + row.read, 0),
  sums: SUMS.map((_, at) => rows.reduce((sum, row) => sum + (row.sums[at] ?? 0), 0)),
  cost: rows.reduce((sum, row) => sum + row.cost, 0),
})

const commitOf = (result: Result): string => {
  const { commit } = result.environment.subject
  return isUnknown(commit) ? 'unknown' : String(commit).slice(0, COMMIT_SHOWN)
}

/** How one side came out: its outcome, and the gates that did not pass, the first few by name. */
function sideOf(label: string, result: Result): string {
  const gates = judged(result)
  const named = (outcome: 'fail' | 'blocked', word: string): string => {
    const found = gates.filter(item => item.outcome === outcome)
    if (found.length === 0) return ''
    const listed = found.slice(0, LISTED).map(item => `${item.gate.name} (${item.note})`)
    const more = found.length > LISTED ? `, and ${String(found.length - LISTED)} more` : ''
    return `, ${String(found.length)} ${word}: ${listed.join('; ')}${more}`
  }
  const passed = gates.filter(item => item.outcome === 'pass').length
  return `<li>${label} <code>${escaped(commitOf(result))}</code>: ${escaped(
    `${outcomeOf(result)}, ${String(passed)} of ${String(gates.length)} gates passed${named('fail', 'failed')}${named('blocked', 'blocked')}`,
  )}</li>`
}

const HEAD = ['hit efficiency', ...SUMS.map(([title]) => title), 'relative cost']
const STYLE =
  'body{font:14px/1.5 system-ui,sans-serif;margin:2rem;color:#1b1b1b}table{border-collapse:collapse}th,td{border:1px solid #c8c8c8;padding:.25rem .6rem;text-align:right}th[scope=row],thead th{text-align:left;background:#f3f3f3}code{font-family:ui-monospace,monospace}'

/** One page that lays two results of the cache suite side by side: the base on the left of each pair, the candidate on the right. */
export function cachePage(base: Result, candidate: Result): string {
  const [from, to] = [rowsOf(base.readings), rowsOf(candidate.readings)]
  const scenarios = [...new Set([...to.keys(), ...from.keys()])]
  const line = (name: string, cells: readonly string[]): string =>
    `<tr><th scope="row">${escaped(name)}</th>${cells.map(cell => `<td>${escaped(cell)}</td>`).join('')}</tr>`
  const shared = scenarios.filter(name => from.has(name) && to.has(name))
  const total =
    shared.length === 0
      ? []
      : [
          line(
            'both walked',
            cellsOf(
              summed(shared.flatMap(name => from.get(name) ?? [])),
              summed(shared.flatMap(name => to.get(name) ?? [])),
            ),
          ),
        ]
  const title = `${SUITE} (${candidate.tier}): ${commitOf(base)} against ${commitOf(candidate)}`
  return [
    '<!doctype html>',
    `<html lang="en"><head><meta charset="utf-8"><title>${escaped(title)}</title><style>${STYLE}</style></head><body>`,
    `<h1>${escaped(title)}</h1>`,
    `<ul>${sideOf('Base', base)}${sideOf('Candidate', candidate)}</ul>`,
    '<p>In each pair the base is on the left and the candidate on the right. Hit efficiency is what was read over what was read and lost; the losses and what was written are tokens; the relative cost is every token priced over an input token that is not cached.</p>',
    '<table><thead>',
    `<tr><th rowspan="2">scenario</th>${HEAD.map((title, at) => `<th colspan="${at === 0 || at === HEAD.length - 1 ? '3' : '2'}">${title}</th>`).join('')}</tr>`,
    `<tr>${HEAD.map((_, at) => `<th>base</th><th>candidate</th>${at === 0 ? '<th>points</th>' : at === HEAD.length - 1 ? '<th>change</th>' : ''}`).join('')}</tr>`,
    '</thead><tbody>',
    ...scenarios.map(name => line(name, cellsOf(from.get(name), to.get(name)))),
    ...total,
    '</tbody></table>',
    '<h2>What these readings do not cover</h2>',
    `<ul>${candidate.limits.map(limit => `<li>${escaped(limit)}</li>`).join('')}</ul>`,
    '</body></html>',
    '',
  ].join('\n')
}

type Io = Readonly<{ out: (line: string) => void; err: (line: string) => void }>

const USAGE =
  'usage: perf cache-page <base result directory> <candidate result directory> --out <file>'

/** Writes the page of two result directories of the cache suite, as `perf compare` keeps them. */
export function cachePageCommand(args: readonly string[], io: Io): number {
  const [base, candidate, flag, out, ...rest] = args
  if (base === undefined || candidate === undefined || flag !== '--out' || out === undefined) {
    io.err(USAGE)
    return 2
  }
  if (rest.length > 0) {
    io.err(USAGE)
    return 2
  }
  const results: Result[] = []
  for (const directory of [base, candidate]) {
    const read = readResult(directory)
    if ('state' in read) {
      io.err(read.reason)
      return 2
    }
    if (read.suite !== SUITE) {
      io.err(`${directory} holds a result of ${read.suite}, not of ${SUITE}`)
      return 2
    }
    results.push(read)
  }
  const [from, to] = results as [Result, Result]
  writeFileSync(out, cachePage(from, to))
  io.out(`Page: ${out}`)
  return 0
}
