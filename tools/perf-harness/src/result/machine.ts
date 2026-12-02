import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isUnknown, unknown, type Field } from '../environment/field.ts'
import type { Probe, Spread } from '../environment/probes.ts'
import { largestDrift } from '../environment/record.ts'
import { median, type Blocked } from '../judgment/growth.ts'
import { ranToItsEnd, type Result } from './result.ts'

export const CALIBRATION_RUNS = 3

export type Range = Readonly<{ median: number; low: number; high: number; unit: string }>

export type TimesOfWork = Readonly<{
  workload: string
  assembly: string
  runs: number
  readings: Readonly<Record<string, Range>>
}>

export type Seen = Readonly<{
  probeDrift: number
  loadPerCore: number
  stolen: number | null
}>

export type MachineTimes = Readonly<{
  schema: 1
  facilityMajor: number
  config: string
  commits: readonly string[]
  probes: Probe
  seen: Seen
  times: Readonly<Record<string, TimesOfWork>>
}>

export const machineFile = (directory: string, config: string): string =>
  join(directory, 'machines', `${config}.json`)

const blocked = (reason: string): Blocked => ({ state: 'blocked', reason })

const rangeOf = (values: readonly number[], unit: string): Range => ({
  median: median(values),
  low: Math.min(...values),
  high: Math.max(...values),
  unit,
})

function spreadOf(spreads: readonly Field<Spread>[]): Field<Spread> {
  const known = spreads.filter((spread): spread is Spread => !isUnknown(spread))
  return known.length === 0
    ? unknown('no run measured it')
    : {
        medianMs: median(known.map(spread => spread.medianMs)),
        highMs: median(known.map(spread => spread.highMs)),
      }
}

const probesOf = (firsts: readonly Probe[]): Probe => ({
  computeMs: median(firsts.map(probe => probe.computeMs)),
  syncWrite: spreadOf(firsts.map(probe => probe.syncWrite)),
  commit: spreadOf(firsts.map(probe => probe.commit)),
})

function seenOf(results: readonly Result[]): Seen {
  const stolen = results
    .map(result => result.environment.state.stolenShare)
    .filter((share): share is number => !isUnknown(share))
  return {
    probeDrift: Math.max(
      ...results.map(result =>
        largestDrift(result.environment.probes.first, result.environment.probes.last),
      ),
    ),
    loadPerCore: Math.max(
      ...results.map(
        result =>
          (result.environment.state.loadBefore[0] ?? 0) / result.environment.machine.cpu.usable,
      ),
    ),
    stolen: stolen.length === 0 ? null : Math.max(...stolen),
  }
}

function workOf(key: string, runs: readonly Result[]): TimesOfWork | Blocked {
  const [first] = runs
  if (first === undefined || runs.length < CALIBRATION_RUNS)
    return blocked(
      `${key}: ${String(runs.length)} runs, a baseline of times takes ${String(CALIBRATION_RUNS)}`,
    )
  if (runs.some(run => run.ids.workload !== first.ids.workload))
    return blocked(`${key}: the runs asked different questions`)
  if (runs.some(run => run.ids.assembly !== first.ids.assembly))
    return blocked(`${key}: the runs measured different assemblies`)
  const timed = first.readings.filter(reading => reading.kind !== 'count')
  const readings: Record<string, Range> = {}
  for (const { name, unit } of timed) {
    const values = runs.map(run => run.readings.find(reading => reading.name === name)?.value)
    if (values.every((value): value is number => value !== undefined))
      readings[name] = rangeOf(values, unit)
  }
  return {
    workload: first.ids.workload,
    assembly: first.ids.assembly,
    runs: runs.length,
    readings,
  }
}

export function machineTimesOf(results: readonly Result[]): MachineTimes | Blocked {
  const [first] = results
  if (first === undefined)
    return blocked('there is no result to take the times of this machine from')
  const unrun = results.find(result => !ranToItsEnd(result))
  if (unrun !== undefined)
    return blocked(`${unrun.suite}.${unrun.tier} did not run to its end: it timed nothing`)
  const unfit = results.find(result => result.fitness.baseline !== 'fit')
  if (unfit !== undefined)
    return blocked(
      `${unfit.suite}.${unfit.tier} cannot be a baseline: ${unfit.fitness.reasons.join('; ')}`,
    )
  if (results.some(result => result.ids.config !== first.ids.config))
    return blocked('the results come from more than one machine configuration')
  if (results.some(result => result.facility.major !== first.facility.major))
    return blocked('the results come from more than one major version of the facility')
  const commits = new Set<string>()
  for (const result of results) {
    const { commit } = result.environment.subject
    if (isUnknown(commit)) return blocked(`${result.suite}.${result.tier}: the commit is not known`)
    commits.add(commit)
  }
  const groups = new Map<string, Result[]>()
  for (const result of results) {
    const key = `${result.suite}.${result.tier}`
    groups.set(key, [...(groups.get(key) ?? []), result])
  }
  const times: Record<string, TimesOfWork> = {}
  for (const [key, runs] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const work = workOf(key, runs)
    if ('state' in work) return work
    times[key] = work
  }
  return {
    schema: 1,
    facilityMajor: first.facility.major,
    config: first.ids.config,
    commits: [...commits].sort(),
    probes: probesOf(results.map(result => result.environment.probes.first)),
    seen: seenOf(results),
    times,
  }
}

export function writeMachineTimes(directory: string, times: MachineTimes): string {
  const file = machineFile(directory, times.config)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(times, null, 2)}\n`)
  return file
}

export function readMachineTimes(directory: string, config: string): MachineTimes | null {
  try {
    const read = JSON.parse(readFileSync(machineFile(directory, config), 'utf8')) as MachineTimes
    return read.schema === 1 && read.config === config ? read : null
  } catch {
    return null
  }
}
