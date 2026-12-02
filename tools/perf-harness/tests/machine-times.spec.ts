import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { unknown } from '../src/environment/field.ts'
import {
  machineFile,
  machineTimesOf,
  readMachineTimes,
  writeMachineTimes,
  type MachineTimes,
} from '../src/result/machine.ts'
import type { Result } from '../src/result/result.ts'

const probe = (computeMs: number, medianMs: number | null = 2) => ({
  computeMs,
  syncWrite: medianMs === null ? unknown('not run') : { medianMs, highMs: medianMs + 1 },
  commit: medianMs === null ? unknown('not run') : { medianMs, highMs: medianMs + 1 },
})

type Over = Readonly<{
  suite?: string
  ms?: number
  load?: number
  stolen?: number | null
  computeMs?: number
  lastComputeMs?: number
  medianMs?: number | null
  config?: string
  major?: number
  commit?: string | null
  workload?: string
  assembly?: string
  unfit?: boolean
  unrun?: boolean
  alone?: boolean
}>

function resultOf(o: Over = {}): Result {
  const computeMs = o.computeMs ?? 10
  return {
    schema: 1,
    facility: { name: '@omne-harness/perf-harness', major: o.major ?? 1 },
    suite: o.suite ?? 'a',
    tier: 'full',
    ids: {
      workload: o.workload ?? 'wl-1',
      assembly: o.assembly ?? 'asm-1',
      config: o.config ?? 'cfg-1',
    },
    environment: {
      machine: { cpu: { usable: 8 } },
      subject: { commit: o.commit === null ? unknown('no git') : (o.commit ?? 'c1'), dirty: false },
      state: {
        loadBefore: [o.load ?? 0.8, 0, 0],
        stolenShare: o.stolen === null ? unknown('not read') : (o.stolen ?? 0.001),
      },
      probes: {
        first: probe(computeMs, o.medianMs === undefined ? 2 : o.medianMs),
        last: probe(o.lastComputeMs ?? computeMs, o.medianMs === undefined ? 2 : o.medianMs),
      },
    },
    fitness: {
      baseline: o.unfit === true ? 'blocked' : 'fit',
      reasons: o.unfit === true ? ['the machine was loaded before the run', 'too warm'] : [],
    },
    readings: [
      { name: 'a step', kind: 'time', unit: 'ms', value: o.ms ?? 10 },
      { name: 'reads of a step', kind: 'count', unit: 'reads', value: 5 },
      ...(o.alone === true ? [{ name: 'only here', kind: 'time', unit: 'ms', value: 1 }] : []),
    ],
    gates:
      o.unrun === true
        ? [
            {
              name: 'the suite ran to its end',
              from: 'the workload itself',
              state: 'blocked',
              detail: 'round 1 did not end',
            },
          ]
        : [],
    controls: [],
    digests: [],
    limits: [],
  } as unknown as Result
}

const three = (o: Over = {}) => [resultOf(o), resultOf(o), resultOf(o)]

function timesOf(results: readonly Result[]): MachineTimes {
  const times = machineTimesOf(results)
  if ('state' in times) throw new Error(times.reason)
  return times
}

const reasonOf = (results: readonly Result[]): string => {
  const times = machineTimesOf(results)
  return 'state' in times ? times.reason : 'written'
}

describe('the times of this machine, taken from runs of the same work', () => {
  it('keeps the median, the lowest and the highest of each time read in every run, and no count', () => {
    const times = timesOf([
      resultOf({ ms: 30, alone: true }),
      resultOf({ ms: 10 }),
      resultOf({ ms: 20 }),
    ])
    expect(times.times['a.full']).toEqual({
      workload: 'wl-1',
      assembly: 'asm-1',
      runs: 3,
      readings: { 'a step': { median: 20, low: 10, high: 30, unit: 'ms' } },
    })
  })

  it('sees the worst the runs met: the largest drift of the probes, the heaviest load per core, the most time taken by the host', () => {
    const times = timesOf([
      resultOf({ load: 0.8, stolen: 0.001, lastComputeMs: 10 }),
      resultOf({ load: 4, stolen: 0.004, lastComputeMs: 15 }),
      resultOf({ load: 1.6, stolen: null, lastComputeMs: 11 }),
    ])
    expect(times.seen).toEqual({ probeDrift: 0.5, loadPerCore: 0.5, stolen: 0.004 })
    expect(timesOf(three({ stolen: null })).seen.stolen).toBeNull()
  })

  it('takes the median of the first probes, and an unknown spread only when no run measured it', () => {
    const times = timesOf([
      resultOf({ computeMs: 9, medianMs: 1 }),
      resultOf({ computeMs: 30, medianMs: null }),
      resultOf({ computeMs: 11, medianMs: 3 }),
    ])
    expect(times.probes).toEqual({
      computeMs: 11,
      syncWrite: { medianMs: 2, highMs: 3 },
      commit: { medianMs: 2, highMs: 3 },
    })
    expect(timesOf(three({ medianMs: null })).probes.syncWrite).toEqual({
      unknown: 'no run measured it',
    })
  })

  it('lists the suites and the commits in order', () => {
    const times = timesOf([
      ...three({ suite: 'c', commit: 'c3' }),
      ...three({ suite: 'a', commit: 'c1' }),
      ...three({ suite: 'b', commit: 'c2' }),
    ])
    expect(Object.keys(times.times)).toEqual(['a.full', 'b.full', 'c.full'])
    expect(times.commits).toEqual(['c1', 'c2', 'c3'])
  })

  it('writes nothing from runs that cannot be held together', () => {
    expect(reasonOf([])).toBe('there is no result to take the times of this machine from')
    expect(reasonOf([...three(), resultOf({ unrun: true })])).toBe(
      'a.full did not run to its end: it timed nothing',
    )
    expect(reasonOf([...three(), resultOf({ unfit: true })])).toBe(
      'a.full cannot be a baseline: the machine was loaded before the run; too warm',
    )
    expect(reasonOf([...three(), resultOf({ config: 'cfg-2' })])).toBe(
      'the results come from more than one machine configuration',
    )
    expect(reasonOf([...three(), resultOf({ major: 2 })])).toBe(
      'the results come from more than one major version of the facility',
    )
    expect(reasonOf([...three(), resultOf({ commit: null })])).toBe(
      'a.full: the commit is not known',
    )
    expect(reasonOf([...three(), resultOf({ workload: 'wl-2' })])).toBe(
      'a.full: the runs asked different questions',
    )
    expect(reasonOf([...three(), resultOf({ assembly: 'asm-2' })])).toBe(
      'a.full: the runs measured different assemblies',
    )
    expect(reasonOf([resultOf(), resultOf()])).toBe(
      'a.full: 2 runs, a baseline of times takes 3',
    )
    expect(reasonOf(three())).toBe('written')
  })
})

describe('the file of the times of this machine', () => {
  let directory = ''
  afterEach(() => rmSync(directory, { recursive: true, force: true }))

  it('reads back what it wrote, and nothing for another configuration or schema', () => {
    directory = mkdtempSync(join(tmpdir(), 'machine-times-'))
    const times = timesOf(three())
    writeMachineTimes(directory, times)
    expect(readMachineTimes(directory, 'cfg-1')).toEqual(times)
    writeFileSync(
      machineFile(directory, 'cfg-3'),
      JSON.stringify({ ...times, config: 'cfg-1' }),
    )
    expect(readMachineTimes(directory, 'cfg-3')).toBeNull()
    writeFileSync(machineFile(directory, 'cfg-1'), JSON.stringify({ ...times, schema: 2 }))
    expect(readMachineTimes(directory, 'cfg-1')).toBeNull()
    expect(readMachineTimes(directory, 'cfg-9')).toBeNull()
  })
})
