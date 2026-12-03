import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  affected,
  baselineFile,
  baselineOf,
  compareCounts,
  compareSteady,
  judged,
  outcomeOf,
  perf,
  readBaseline,
  readResult,
  runPaired,
  select,
  steadyOf,
  unknown,
  type Control,
  type Gate,
  type Measured,
  type Result,
  type Sample,
  type Setting,
  type Side,
  type Suite,
} from '../src/index.ts'
import { described, steady } from './machine.ts'

const gate = (over: Partial<Gate> = {}): Gate => ({
  name: 'reads of one step',
  from: 'multi-step: reads',
  state: 'pass',
  detail: 'ratios 1, 1, 1',
  ...over,
})

const control = (over: Partial<Control> = {}): Control => ({
  gate: 'reads of one step',
  expected: 'fail',
  state: 'fail',
  detail: 'ratios 1, 2, 4',
  ...over,
})

describe('what the gates of a result come to', () => {
  it('passes when every gate passes and every sample came out as it must', () => {
    expect(outcomeOf({ gates: [gate()], controls: [control()] })).toBe('pass')
  })

  it('fails on a failed gate, even beside a blocked one', () => {
    const gates = [gate({ state: 'fail' }), gate({ name: 'other', state: 'blocked' })]
    expect(outcomeOf({ gates, controls: [] })).toBe('fail')
  })

  it('is blocked, never passed, on a blocked gate or with no gate at all', () => {
    expect(outcomeOf({ gates: [gate({ state: 'blocked' })], controls: [] })).toBe('blocked')
    expect(outcomeOf({ gates: [], controls: [] })).toBe('blocked')
  })

  it('blocks a gate whose must-fail sample got through, whatever the gate said', () => {
    const result = { gates: [gate()], controls: [control({ state: 'pass' })] }
    expect(judged(result)[0]).toMatchObject({
      outcome: 'blocked',
      note: 'its must-fail sample came out pass',
    })
    expect(
      outcomeOf({ gates: [gate()], controls: [control({ expected: 'pass', state: 'fail' })] }),
    ).toBe('blocked')
  })

  it('lets a failure that was accepted stand, and fails once it no longer fails', () => {
    const known = { card: '#1752', reason: 'the fix belongs to the next run' }
    expect(judged({ gates: [gate({ state: 'fail', known })], controls: [] })[0]).toMatchObject({
      outcome: 'pass',
      note: 'known failure, accepted in #1752: the fix belongs to the next run (ratios 1, 1, 1)',
    })
    expect(judged({ gates: [gate({ state: 'pass', known })], controls: [] })[0]).toMatchObject({
      outcome: 'fail',
      note: 'no longer fails: remove the acceptance of #1752 (ratios 1, 1, 1)',
    })
    expect(outcomeOf({ gates: [gate({ state: 'blocked', known })], controls: [] })).toBe('blocked')
  })
})

const suiteOf = (id: string, measured: () => Measured, sample?: Suite['sample']): Suite => ({
  id,
  title: `the ${id} suite`,
  tiers: ['short', 'full'],
  paths: [`packages/${id}`, 'apps/server/src/'],
  limits: ['times of a single run'],
  plan: tier => ({
    workload: { suite: id, tier, steps: 4 },
    assembly: { synchronous: 'full' },
    settings: { journalMode: 'wal', synchronous: 'full' },
    release: true,
  }),
  measure: () => Promise.resolve(measured()),
  sample: sample ?? (() => Promise.resolve({ measures: { wall: 100, cpu: 50 }, digests: ['a'] })),
})

const counts = (reads: number): Measured => ({
  readings: [
    { name: 'reads of one step', kind: 'count', unit: 'reads', value: reads },
    { name: 'commits of one step', kind: 'count', unit: 'commits', value: 3 },
    { name: 'a step', kind: 'time', unit: 'ms', value: 12 },
  ],
  gates: [gate({ state: reads === 10 ? 'pass' : 'fail' })],
  controls: [control()],
  digests: ['sha256:one', 'sha256:two'],
})

describe('suites', () => {
  const suites = [suiteOf('a', () => counts(10)), suiteOf('b', () => counts(10))]

  it('are affected by a change under one of their paths, not by a path that only begins alike', () => {
    expect(affected(suites, ['packages/a/src/x.ts']).map(suite => suite.id)).toEqual(['a'])
    expect(affected(suites, ['apps/server/src/y.ts']).map(suite => suite.id)).toEqual(['a', 'b'])
    expect(affected(suites, ['packages/ab/x.ts', 'apps/server/srcs/y.ts', 'docs/z.md'])).toEqual([])
  })

  it('are all selected when none is named, and a name nobody has is told back', () => {
    expect(select(suites, [])).toEqual({ suites })
    expect(select(suites, ['b'])).toEqual({ suites: [suites[1]] })
    expect(select(suites, ['b', 'x'])).toEqual({ unknown: ['x'] })
  })
})

describe('a paired run', () => {
  const flat = (side: Side): Promise<Sample> =>
    Promise.resolve({
      measures: { wall: side === 'candidate' ? 130 : 100, cpu: 90 },
      digests: ['a'],
    })

  it('stops as soon as the first measure can be judged, at ten rounds, and judges every other measure too', async () => {
    const paired = await runPaired(flat)
    expect(paired).toMatchObject({
      rounds: 10,
      equivalence: { state: 'equivalent' },
      verdicts: { wall: { state: 'slower' }, cpu: { state: 'unchanged' } },
    })
  })

  it('goes on to the limit while the evidence is not enough', async () => {
    let calls = 0
    const noisy = (side: Side, round: number): Promise<Sample> => {
      calls += 1
      const swing = ((round * 7 + (side === 'self' ? 3 : 0)) % 5) * 20
      return Promise.resolve({ measures: { wall: 100 + swing }, digests: [] })
    }
    const paired = await runPaired(noisy, { limit: 14 })
    expect(paired.rounds).toBe(14)
    expect(paired.verdicts?.['wall']?.state).toBe('insufficient')
    expect(calls).toBe(14 * 3)
  })

  it('holds each measure to its own smallest change worth acting on', async () => {
    const reads = (side: Side): Promise<Sample> =>
      Promise.resolve({ measures: { reads: side === 'candidate' ? 1020 : 1000 }, digests: [] })
    expect((await runPaired(reads)).verdicts?.['reads']?.state).toBe('unchanged')
    const strict = await runPaired(reads, { minimumChange: { reads: 0.01 } })
    expect(strict.verdicts?.['reads']?.state).toBe('slower')
  })

  it('does not judge anything once the candidate did other work, and says where', async () => {
    const other = (side: Side): Promise<Sample> =>
      Promise.resolve({
        measures: { wall: 1 },
        digests: side === 'candidate' ? ['a', 'x'] : ['a', 'b'],
      })
    expect(await runPaired(other)).toEqual({
      equivalence: { state: 'different', first: 1 },
      verdicts: null,
      rounds: 1,
    })
  })

  it('cannot judge a base whose own two runs differ', async () => {
    const unstable = (side: Side): Promise<Sample> =>
      Promise.resolve({ measures: { wall: 1 }, digests: [side] })
    expect((await runPaired(unstable)).equivalence).toEqual({ state: 'unstable', first: 0 })
  })

  it('refuses a sample that carries no measure', async () => {
    await expect(runPaired(() => Promise.resolve({ measures: {}, digests: [] }))).rejects.toThrow(
      'a sample carries no measure',
    )
  })

  it('does not take the place a side runs in for a change: that is what rotation is for', async () => {
    const warming = [1.3, 1.15, 1]
    let place = 0
    const byPlace = (): Promise<Sample> => {
      const factor = warming[place % 3] ?? 1
      place += 1
      return Promise.resolve({ measures: { wall: 100 * factor }, digests: [] })
    }
    expect((await runPaired(byPlace, { limit: 12 })).verdicts?.['wall']?.state).toBe('insufficient')
    place = 0
    const fixed = await runPaired(byPlace, {
      limit: 12,
      order: () => ['base', 'self', 'candidate'],
    })
    expect(fixed.verdicts?.['wall']?.state).toBe('faster')
  })
})

describe('the command line', () => {
  let scratch: string
  let lines: string[]
  let errors: string[]
  const io = { out: (line: string) => lines.push(line), err: (line: string) => errors.push(line) }

  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'perf-harness-cli-')))
    lines = []
    errors = []
  })

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true })
  })

  const setting = (suites: readonly Suite[], over: Partial<Setting> = {}): Setting => {
    const base = described()
    return {
      root: '/checkout',
      suites,
      baselines: join(scratch, 'baselines'),
      results: join(scratch, 'results'),
      scratch: join(scratch, 'data'),
      pinnedNode: process.versions.node,
      sources: {
        ...base,
        run: (command, args) =>
          command !== 'git'
            ? base.run(command, args)
            : args.includes('rev-parse')
              ? `${'c'.repeat(40)}\n`
              : args.includes('diff')
                ? 'packages/a/src/x.ts\ndocs/y.md\n'
                : '',
      },
      probe: () => steady,
      now: () => new Date('2026-11-27T12:00:00Z'),
      ...over,
    }
  }

  const resultIn = (directory: string): Result => {
    const result = readResult(directory)
    if ('state' in result) throw new Error(result.reason)
    return result
  }

  it('prints the record, the three identifiers and whether there is a baseline, and runs no suite', async () => {
    let ran = false
    const suite = suiteOf('a', () => {
      ran = true
      return counts(10)
    })
    expect(await perf(['env', 'a'], setting([suite]), io)).toBe(0)
    const printed = JSON.parse(lines.join('\n')) as Record<string, unknown>
    expect(ran).toBe(false)
    expect(printed['ids']).toMatchObject({
      workload: expect.stringMatching(/^wl-/),
      assembly: expect.stringMatching(/^asm-/),
      config: expect.stringMatching(/^cfg-/),
    })
    expect(printed['baselines']).toEqual({ counts: 'none', timesOfThisMachine: 'none' })
    expect(Object.keys(printed['environment'] as object)).toEqual([
      'machine',
      'beside',
      'subject',
      'state',
      'probes',
    ])
    expect(readdirSync(join(scratch, 'data'))).toEqual([])
  })

  it('prints only the identifier of the machine when no suite is named', async () => {
    expect(await perf(['env'], setting([suiteOf('a', () => counts(10))]), io)).toBe(0)
    expect((JSON.parse(lines.join('\n')) as { ids: object }).ids).toEqual({
      config: expect.stringMatching(/^cfg-/),
    })
  })

  it('runs a suite, writes the result, prints a report that says it has no baseline, and exits 0', async () => {
    const out = join(scratch, 'out')
    expect(
      await perf(['run', 'a', '--out', out], setting([suiteOf('a', () => counts(10))]), io),
    ).toBe(0)
    const result = resultIn(join(out, 'a.short'))
    expect(result).toMatchObject({ suite: 'a', tier: 'short', limits: ['times of a single run'] })
    expect(result.environment.subject).toMatchObject({ commit: 'c'.repeat(40), dirty: false })
    const report = lines.join('\n')
    expect(report).toContain('# a (short): pass')
    expect(report).toContain('Blocked: no baseline to compare with.')
    expect(report).toContain('- times of a single run')
    expect(report).toContain(`Result: ${join(out, 'a.short')}`)
  })

  describe('the load before a suite', () => {
    const loads = (values: readonly number[], pauses: { count: number }): Partial<Setting> => {
      const base = setting([]).sources
      return {
        sources: {
          ...base,
          read: path =>
            path === '/proc/loadavg'
              ? `${String(values[Math.min(pauses.count, values.length - 1)])} 1.00 1.00 1/812 40321\n`
              : base.read(path),
        },
        pause: ms => {
          expect(ms).toBe(5000)
          pauses.count += 1
          return Promise.resolve()
        },
      }
    }

    it('waits in steps of five seconds until it falls under the line, then measures a qualified suite', async () => {
      const pauses = { count: 0 }
      const out = join(scratch, 'out')
      const suite = suiteOf('a', () => counts(10))
      expect(
        await perf(
          ['run', 'a', '--out', out],
          setting([suite], loads([1000, 900, 0.01], pauses)),
          io,
        ),
      ).toBe(0)
      expect(pauses.count).toBe(2)
      const result = resultIn(join(out, 'a.short'))
      expect(result.environment.state.loadBefore[0]).toBe(0.01)
      expect(result.fitness.stateQualified).toBe(true)
    })

    it('stops waiting after five minutes and measures a suite that is then not qualified', async () => {
      const pauses = { count: 0 }
      const out = join(scratch, 'out')
      const suite = suiteOf('a', () => counts(10))
      expect(
        await perf(['run', 'a', '--out', out], setting([suite], loads([1000], pauses)), io),
      ).toBe(0)
      expect(pauses.count).toBe(60)
      expect(resultIn(join(out, 'a.short')).fitness.reasons).toContain(
        'the machine was loaded before the run',
      )
    })

    it('does not wait to print the record of the machine', async () => {
      const pauses = { count: 0 }
      expect(
        await perf(
          ['env', 'a'],
          setting([suiteOf('a', () => counts(10))], loads([1000], pauses)),
          io,
        ),
      ).toBe(0)
      expect(pauses.count).toBe(0)
    })
  })

  it('exits 1 when a gate fails and 2 when a suite decides nothing', async () => {
    expect(await perf(['run', 'a'], setting([suiteOf('a', () => counts(11))]), io)).toBe(1)
    const none: Measured = { readings: [], gates: [], controls: [], digests: [] }
    expect(await perf(['run', 'a'], setting([suiteOf('a', () => none)]), io)).toBe(2)
    expect(
      existsSync(join(scratch, 'results', '2026-11-27T12-00-00-000Z', 'a.short', 'result.json')),
    ).toBe(true)
  })

  it('reports a suite that could not run as blocked with what stopped it, and goes on to the next', async () => {
    const broken: Suite = {
      ...suiteOf('a', () => counts(10)),
      measure: () => Promise.reject(new Error('the lab did not set up')),
    }
    expect(await perf(['run'], setting([broken, suiteOf('b', () => counts(10))]), io)).toBe(2)
    const printed = lines.join('\n')
    expect(printed).toContain('# a (short): blocked')
    expect(printed).toContain(
      '| the suite ran to its end | blocked | the workload itself | the lab did not set up |',
    )
    expect(printed).toContain('# b (short): pass')
  })

  it('keeps no baseline of counts from a suite that did not run to its end', async () => {
    const broken: Suite = {
      ...suiteOf('a', () => counts(10)),
      measure: () => Promise.reject(new Error('round 1 did not end')),
    }
    const both = setting([broken, suiteOf('b', () => counts(10))])
    expect(await perf(['run', '--write-baseline'], both, io)).toBe(2)
    expect(errors).toEqual([
      'a: no baseline written: the suite did not run to its end: it counted nothing',
    ])
    expect(readBaseline(both.baselines, 'a', 'short')).toBeNull()
    expect(readBaseline(both.baselines, 'b', 'short')).not.toBeNull()
  })

  it('writes a baseline of the counts, and later runs are held against it item by item', async () => {
    const first = setting([suiteOf('a', () => counts(10))])
    expect(await perf(['run', 'a', '--tier', 'full', '--write-baseline'], first, io)).toBe(0)
    expect(readBaseline(first.baselines, 'a', 'full')).toMatchObject({
      commit: 'c'.repeat(40),
      counts: { 'commits of one step': 3, 'reads of one step': 10 },
    })
    lines = []
    expect(await perf(['run', 'a', '--tier', 'full'], first, io)).toBe(0)
    expect(lines.join('\n')).toContain(
      `Comparable. All 2 counts equal those of \`${'c'.repeat(40)}\`.`,
    )
    lines = []
    await perf(['run', 'a', '--tier', 'full'], setting([suiteOf('a', () => counts(11))]), io)
    expect(lines.join('\n')).toContain('| reads of one step | 10 | 11 |')
    lines = []
    await perf(['env', 'a', '--tier', 'full'], first, io)
    expect((JSON.parse(lines.join('\n')) as { baselines: object }).baselines).toMatchObject({
      counts: { commit: 'c'.repeat(40), sameQuestion: true },
    })
  })

  it('writes no baseline from a tree that is not clean', async () => {
    const base = setting([suiteOf('a', () => counts(10))])
    const dirty = {
      ...base,
      sources: {
        ...base.sources,
        run: (command: string, args: readonly string[]) =>
          args.includes('status') ? ' M x.ts\n' : base.sources.run(command, args),
      },
    }
    expect(await perf(['run', 'a', '--write-baseline'], dirty, io)).toBe(2)
    expect(errors).toEqual([
      'a: no baseline written: the working tree was not clean: the result cannot be a baseline',
    ])
    expect(readBaseline(dirty.baselines, 'a', 'short')).toBeNull()
  })

  it('writes the baselines of several suites of one run: the first one written does not dirty the tree under the next', async () => {
    const base = setting([suiteOf('a', () => counts(10)), suiteOf('b', () => counts(10))])
    const tracked = {
      ...base,
      sources: {
        ...base.sources,
        run: (command: string, args: readonly string[]) =>
          args.includes('status') && existsSync(base.baselines)
            ? ' M baselines/a.short.json\n'
            : base.sources.run(command, args),
      },
    }
    expect(await perf(['run', '--write-baseline'], tracked, io)).toBe(0)
    expect(errors).toEqual([])
    expect(readBaseline(base.baselines, 'a', 'short')).not.toBeNull()
    expect(readBaseline(base.baselines, 'b', 'short')).not.toBeNull()
  })

  it('does not hold a candidate to a count the base itself does not keep from one run to the next', async () => {
    let runs = 0
    const moving = (): Measured => {
      const measured = counts(10)
      runs += 1
      return {
        ...measured,
        readings: [
          ...measured.readings,
          { name: 'bytes of one step', kind: 'count', unit: 'bytes', value: 1000 + (runs % 2) },
        ],
      }
    }
    const prepared = setting([suiteOf('a', moving)], {
      prepare: commit => Promise.resolve(`/at/${commit}`),
    })
    expect(await perf(['compare', 'base', 'cand', 'a', '--counts-only'], prepared, io)).toBe(2)
    expect(lines.join('\n')).toContain(
      'Blocked: the base differs from itself in bytes of one step: what moves between two runs of one commit is not a count of steps.',
    )
    lines.length = 0
    const still = setting([suiteOf('a', () => counts(10))], {
      prepare: commit => Promise.resolve(`/at/${commit}`),
    })
    expect(await perf(['compare', 'base', 'cand', 'a', '--counts-only'], still, io)).toBe(0)
    expect(lines.join('\n')).toContain('Comparable. All 2 counts equal those of')
  })

  it('measures a candidate that differs once more, and does not call a count it does not keep a difference', async () => {
    const places: string[] = []
    const at = (measuredAt: (root: string, nth: number) => Measured): Suite => ({
      ...suiteOf('a', () => counts(10)),
      measure: (_tier, place) => {
        places.push(place.root)
        return Promise.resolve(
          measuredAt(place.root, places.filter(root => root === place.root).length),
        )
      },
    })
    const prepare = (commit: string) => Promise.resolve(`/at/${commit}`)
    const once = at((root, nth) => {
      const first = root === '/at/cand' && nth === 1
      return {
        ...counts(first ? 12 : 10),
        readings: counts(first ? 12 : 10).readings.map(reading =>
          first && reading.kind === 'count' ? { ...reading, value: reading.value + 2 } : reading,
        ),
      }
    })
    expect(
      await perf(
        ['compare', 'base', 'cand', 'a', '--counts-only'],
        setting([once], { prepare }),
        io,
      ),
    ).toBe(2)
    expect(places).toEqual(['/at/base', '/at/base', '/at/cand', '/at/cand'])
    expect(lines.join('\n')).toContain(
      'Blocked: the candidate differs from itself in commits of one step, reads of one step: what moves between two runs of one commit is not a count of steps.',
    )
    lines.length = 0
    places.length = 0
    const always = at(root => counts(root === '/at/cand' ? 12 : 10))
    expect(
      await perf(
        ['compare', 'base', 'cand', 'a', '--counts-only'],
        setting([always], { prepare }),
        io,
      ),
    ).toBe(1)
    expect(places).toHaveLength(4)
    expect(lines.join('\n')).toContain('| reads of one step | 10 | 12 |')
    lines.length = 0
    places.length = 0
    const same = at(() => counts(10))
    expect(
      await perf(
        ['compare', 'base', 'cand', 'a', '--counts-only'],
        setting([same], { prepare }),
        io,
      ),
    ).toBe(0)
    expect(places).toHaveLength(3)
  })

  it('compares the counts of two results, and refuses two that asked different questions', async () => {
    const one = join(scratch, 'one')
    const two = join(scratch, 'two')
    await perf(['run', 'a', '--out', one], setting([suiteOf('a', () => counts(10))]), io)
    await perf(['run', 'a', '--out', two], setting([suiteOf('a', () => counts(12))]), io)
    lines = []
    expect(
      await perf(['compare', join(one, 'a.short'), join(two, 'a.short')], setting([]), io),
    ).toBe(1)
    expect(lines.join('\n')).toContain('| reads of one step | 10 | 12 |')
    expect(
      await perf(['compare', join(one, 'a.short'), join(one, 'a.short')], setting([]), io),
    ).toBe(0)
    const full = join(scratch, 'full')
    await perf(
      ['run', 'a', '--tier', 'full', '--out', full],
      setting([suiteOf('a', () => counts(10))]),
      io,
    )
    lines = []
    expect(
      await perf(['compare', join(one, 'a.short'), join(full, 'a.full')], setting([]), io),
    ).toBe(2)
    expect(lines.join('\n')).toContain('Refused: the workloads differ.')
    const compared = compareCounts(
      baselineOf(resultIn(join(one, 'a.short'))) as never,
      resultIn(join(full, 'a.full')),
    )
    expect(compared).toEqual({ state: 'refused', reason: 'the workloads differ' })
  })

  it('keeps the counts of a baseline by name, in one file for a suite and a tier, and reads no other schema', async () => {
    const mixed = (): Measured => ({
      ...counts(10),
      readings: [
        { name: 'z of one step', kind: 'count', unit: 'commits', value: 1 },
        { name: 'a of one step', kind: 'count', unit: 'commits', value: 2 },
        { name: 'k of one step', kind: 'count', unit: 'commits', value: 3 },
        { name: 'b of one step', kind: 'clocked', unit: 'reads', value: 4 },
      ],
    })
    const base = setting([suiteOf('a', mixed)])
    const out = join(scratch, 'kept')
    expect(await perf(['run', 'a', '--out', out, '--write-baseline'], base, io)).toBe(0)
    const result = resultIn(join(out, 'a.short'))
    const baseline = baselineOf(result)
    if ('state' in baseline) throw new Error(baseline.reason)
    expect(Object.keys(baseline.counts)).toEqual([
      'a of one step',
      'k of one step',
      'z of one step',
    ])
    const file = baselineFile(base.baselines, 'a', 'short')
    expect(file).toBe(join(base.baselines, 'a.short.json'))
    expect(readBaseline(base.baselines, 'a', 'short')).toEqual(baseline)
    const later: Result = {
      ...result,
      readings: result.readings.map(reading => ({
        ...reading,
        kind: 'count',
        value: reading.value + 1,
      })),
    }
    expect(compareCounts(baseline, later)).toMatchObject({
      state: 'different',
      differences: [
        { name: 'a of one step', base: 2, now: 3 },
        { name: 'b of one step', base: null, now: 5 },
        { name: 'k of one step', base: 3, now: 4 },
        { name: 'z of one step', base: 1, now: 2 },
      ],
    })
    writeFileSync(file, JSON.stringify({ ...baseline, schema: 2 }))
    expect(readBaseline(base.baselines, 'a', 'short')).toBeNull()
  })

  it('makes no baseline of a result whose commit is not known or whose tree was not clean, and says which', async () => {
    const out = join(scratch, 'unfit')
    await perf(['run', 'a', '--out', out], setting([suiteOf('a', () => counts(10))]), io)
    const result = resultIn(join(out, 'a.short'))
    const subject = result.environment.subject
    const withSubject = (over: Partial<typeof subject>): Result => ({
      ...result,
      environment: { ...result.environment, subject: { ...subject, ...over } },
    })
    expect(baselineOf(withSubject({ commit: unknown('not a checkout') }))).toEqual({
      state: 'blocked',
      reason: 'the commit of the result is not known',
    })
    const unclean = {
      state: 'blocked',
      reason: 'the working tree was not clean: the result cannot be a baseline',
    }
    expect(baselineOf(withSubject({ dirty: true }))).toEqual(unclean)
    expect(steadyOf('base', withSubject({ dirty: true }), result)).toEqual(unclean)
    expect(compareSteady(withSubject({ dirty: true }), result, result)).toEqual(unclean)
  })

  it('compares two commits: the counts of each side, then timed rounds over the three sides', async () => {
    const sides: string[] = []
    const suite: Suite = {
      ...suiteOf('a', () => counts(10)),
      measure: (_tier, place) => Promise.resolve(counts(place.root === '/at/cand' ? 12 : 10)),
      sample: (_tier, place) => {
        sides.push(place.root)
        expect(existsSync(place.dataDirectory)).toBe(true)
        return Promise.resolve({
          measures: { 'wall ms': place.root === '/at/cand' ? 80 : 100, 'processor ms': 60 },
          digests: ['a'],
        })
      },
    }
    const prepared = setting([suite], { prepare: commit => Promise.resolve(`/at/${commit}`) })
    expect(await perf(['compare', 'base', 'cand', 'a'], prepared, io)).toBe(1)
    const printed = lines.join('\n')
    expect(printed).toContain('| reads of one step | 10 | 12 |')
    expect(printed).toContain('a: wall ms faster after 10 rounds (median -20.0%')
    expect(printed).toContain('a: processor ms unchanged after 10 rounds')
    expect(sides.slice(0, 3)).toEqual(['/at/base', '/at/base', '/at/cand'])
    expect(sides).toHaveLength(30)
    sides.length = 0
    await perf(['compare', 'base', 'cand', 'a', '--counts-only'], prepared, io)
    expect(sides).toEqual([])
  })

  it('keeps the result of each side of two commits, so the two can be read and compared again', async () => {
    const suite: Suite = {
      ...suiteOf('a', () => counts(10)),
      measure: (_tier, place) => Promise.resolve(counts(place.root === '/at/cand' ? 12 : 10)),
    }
    const prepared = setting([suite], { prepare: commit => Promise.resolve(`/at/${commit}`) })
    await perf(['compare', 'base', 'cand', 'a', '--counts-only'], prepared, io)
    const kept = join(scratch, 'results', '2026-11-27T12-00-00-000Z')
    expect(lines).toContain(
      `Results: ${join(kept, 'base', 'a.short')} ${join(kept, 'candidate', 'a.short')}`,
    )
    expect(resultIn(join(kept, 'base', 'a.short')).readings[0]?.value).toBe(10)
    expect(resultIn(join(kept, 'candidate', 'a.short')).readings[0]?.value).toBe(12)
    lines.length = 0
    expect(
      await perf(
        ['compare', join(kept, 'base', 'a.short'), join(kept, 'candidate', 'a.short')],
        setting([]),
        io,
      ),
    ).toBe(1)
    expect(lines.join('\n')).toContain('| reads of one step | 10 | 12 |')
  })

  it('holds a measure to the smallest change its suite names, and answers 1 when any measure got worse', async () => {
    const sample: Suite['sample'] = (_tier, place) =>
      Promise.resolve({
        measures: { 'wall ms': 100, 'bytes of a step': place.root === '/at/cand' ? 1010 : 1000 },
        digests: ['a'],
      })
    const coarse = suiteOf('a', () => counts(10), sample)
    const prepared = (suite: Suite): Setting =>
      setting([suite], { prepare: commit => Promise.resolve(`/at/${commit}`) })
    expect(await perf(['compare', 'base', 'cand', 'a'], prepared(coarse), io)).toBe(0)
    expect(lines.join('\n')).toContain('a: bytes of a step unchanged after 10 rounds')
    lines.length = 0
    const fine: Suite = { ...coarse, changes: { 'bytes of a step': 0.001 } }
    expect(await perf(['compare', 'base', 'cand', 'a'], prepared(fine), io)).toBe(1)
    const printed = lines.join('\n')
    expect(printed).toContain('a: wall ms unchanged after 10 rounds')
    expect(printed).toContain('a: bytes of a step slower after 10 rounds (median 1.0%')
  })

  it('does not time anything on a runtime that is not the pinned one, and says why', async () => {
    const suite = suiteOf('a', () => counts(10))
    const off = setting([suite], {
      pinnedNode: '0.0.1',
      prepare: commit => Promise.resolve(commit),
    })
    expect(await perf(['compare', 'base', 'cand'], off, io)).toBe(2)
    expect(lines.join('\n')).toContain('a: times are blocked on this machine: Node')
  })

  describe('the times of this machine', () => {
    const runs = async (suites: readonly Suite[], times: number, over: Partial<Setting> = {}) => {
      const directories: string[] = []
      for (let run = 0; run < times; run += 1) {
        const out = join(scratch, `run-${String(run)}`)
        await perf(['run', '--out', out], setting(suites, over), io)
        directories.push(out)
      }
      return directories
    }

    it('takes the median, lowest and highest of every reading that is not a count over three runs', async () => {
      const directories = await runs([suiteOf('a', () => counts(10))], 3)
      lines = []
      expect(await perf(['calibrate', ...directories], setting([]), io)).toBe(0)
      const file = lines[0]?.replace('Times of this machine: ', '') ?? ''
      const written = JSON.parse(readFileSync(file, 'utf8')) as {
        config: string
        commits: string[]
        probes: unknown
        times: Record<string, { runs: number; readings: Record<string, unknown> }>
      }
      expect(file).toBe(join(scratch, 'baselines', 'machines', `${written.config}.json`))
      expect(written.commits).toEqual(['c'.repeat(40)])
      expect(written.probes).toEqual(steady)
      expect(written.times['a.short']).toMatchObject({
        runs: 3,
        readings: { 'a step': { median: 12, low: 12, high: 12, unit: 'ms' } },
      })
      expect(Object.keys(written.times['a.short']?.readings ?? {})).toEqual(['a step'])
      expect(lines.join('\n')).toContain('the probes moved at most 0.0% within a run (line 10.0%)')
      lines = []
      await perf(['env', 'a'], setting([suiteOf('a', () => counts(10))]), io)
      expect((JSON.parse(lines.join('\n')) as { baselines: object }).baselines).toMatchObject({
        timesOfThisMachine: { commits: ['c'.repeat(40)], works: 1 },
      })
    })

    it('writes nothing from fewer than three runs of a suite, or from a run that cannot be a baseline', async () => {
      const two = await runs([suiteOf('a', () => counts(10))], 2)
      const short = 'no times of this machine written: a.short: 2 runs, a baseline of times takes 3'
      expect(await perf(['calibrate'], setting([]), io)).toBe(2)
      expect(await perf(['calibrate', ...two], setting([]), io)).toBe(2)
      expect(errors.at(-1)).toBe(short)
      expect(await perf(['calibrate', ...two, `${two[0] ?? ''}/`], setting([]), io)).toBe(2)
      expect(errors.at(-1)).toBe(short)
      expect(
        await perf(['calibrate', ...two, join(scratch, 'run-0', 'a.short')], setting([]), io),
      ).toBe(2)
      expect(errors.at(-1)).toBe(
        'no times of this machine written: a.short: 2 runs, a baseline of times takes 3',
      )
      const clean = setting([]).sources
      const dirty = await runs([suiteOf('b', () => counts(10))], 3, {
        sources: {
          ...clean,
          run: (command, args) =>
            args.includes('status') ? ' M x.ts\n' : clean.run(command, args),
        },
      })
      expect(await perf(['calibrate', ...dirty], setting([]), io)).toBe(2)
      expect(errors.at(-1)).toContain('b.short cannot be a baseline')
      expect(existsSync(join(scratch, 'baselines', 'machines'))).toBe(false)
    })

    it('takes no times from a run whose suite did not run to its end', async () => {
      const broken: Suite = {
        ...suiteOf('a', () => counts(10)),
        measure: () => Promise.reject(new Error('round 1 did not end')),
      }
      expect(await perf(['calibrate', ...(await runs([broken], 3))], setting([]), io)).toBe(2)
      expect(errors.at(-1)).toBe(
        'no times of this machine written: a.short did not run to its end: it timed nothing',
      )
      expect(existsSync(join(scratch, 'baselines', 'machines'))).toBe(false)
    })

    it('holds the probes of a later run to the times of this machine, and only once there are some', async () => {
      const suite = suiteOf('a', () => counts(10))
      const out = join(scratch, 'later')
      await perf(
        ['run', '--out', out],
        setting([suite], { probe: () => ({ ...steady, computeMs: 30 }) }),
        io,
      )
      expect(resultIn(join(out, 'a.short')).fitness.probesHold).toBeNull()
      await perf(['calibrate', ...(await runs([suite], 3))], setting([]), io)
      await perf(
        ['run', '--out', out],
        setting([suite], { probe: () => ({ ...steady, computeMs: 30 }) }),
        io,
      )
      expect(resultIn(join(out, 'a.short')).fitness).toMatchObject({
        probesHold: false,
        reasons: ['the probes drifted from the baseline of this machine: compute'],
      })
    })
  })

  describe('two objects asked one question', () => {
    const objectOf = (id: string, wallMs: number, question = 'one'): Suite => ({
      ...suiteOf(
        id,
        () => counts(10),
        () => Promise.resolve({ measures: { 'wall ms': wallMs }, digests: ['requests 2'] }),
      ),
      plan: tier => ({
        workload: { suite: 'shared', tier, question },
        assembly: { object: id },
        settings: { journalMode: 'wal', synchronous: 'full' },
        release: true,
      }),
    })

    it('runs each once, then times them in rounds of the first, the first again and the second', async () => {
      const order: string[] = []
      const watched = (suite: Suite): Suite => ({
        ...suite,
        sample: async (tier, place) => {
          order.push(suite.id)
          return suite.sample(tier, place)
        },
      })
      const suites = [watched(objectOf('ours', 100)), watched(objectOf('theirs', 80))]
      expect(await perf(['versus', 'theirs', 'ours'], setting(suites), io)).toBe(1)
      const printed = lines.join('\n')
      expect(printed).toContain('# theirs (short): pass')
      expect(printed).toContain('# ours (short): pass')
      expect(printed).toContain('ours against theirs: wall ms slower after 10 rounds (median 25.0%')
      expect(order.slice(0, 3).sort()).toEqual(['ours', 'theirs', 'theirs'])
      expect(order).toHaveLength(30)
      const kept = join(scratch, 'results', '2026-11-27T12-00-00-000Z')
      expect(resultIn(join(kept, 'base', 'theirs.short')).suite).toBe('theirs')
      expect(resultIn(join(kept, 'candidate', 'ours.short')).suite).toBe('ours')
    })

    it('compares nothing between two suites that ask different questions, or without two suites', async () => {
      const suites = [objectOf('ours', 100), objectOf('theirs', 80, 'another')]
      expect(await perf(['versus', 'theirs', 'ours'], setting(suites), io)).toBe(2)
      expect(errors.at(-1)).toBe('theirs and ours ask different questions: nothing is compared')
      expect(await perf(['versus', 'ours'], setting(suites), io)).toBe(2)
      expect(await perf(['versus', 'ours', 'nobody'], setting(suites), io)).toBe(2)
      expect(lines).toEqual([])
    })

    it('does not time two objects when either did not do the work', async () => {
      const broken = { ...objectOf('theirs', 80), measure: () => Promise.resolve(counts(11)) }
      let sampled = 0
      const ours = {
        ...objectOf('ours', 100),
        sample: () => (
          (sampled += 1),
          Promise.resolve({ measures: { 'wall ms': 1 }, digests: [] })
        ),
      }
      expect(await perf(['versus', 'theirs', 'ours'], setting([broken, ours]), io)).toBe(1)
      expect(lines.join('\n')).toContain(
        'theirs: the object did not pass the gates of the work: speed is not judged',
      )
      expect(sampled).toBe(0)
    })
  })

  it('answers 2 and says what is wrong on wrong use', async () => {
    const one = setting([suiteOf('a', () => counts(10))])
    expect(await perf([], one, io)).toBe(2)
    expect(await perf(['help'], one, io)).toBe(0)
    expect(lines[1]).toContain(
      [
        '  profile <suite> [--tier <tier>] [--out <directory>]',
        '                                  run one suite with the processor profile of the server on, and',
        '                                  print where its processor time grows from the early units of',
        '                                  the run to the late ones; gates nothing',
      ].join('\n'),
    )
    for (const args of [
      ['run', 'nobody'],
      ['run', 'a', '--tier', 'huge'],
      ['run', '--tier'],
      ['run', '--loud'],
      ['fly'],
      ['compare', 'x'],
      ['compare', 'base', 'cand'],
      ['affected'],
      ['report'],
      ['report', join(scratch, 'nothing')],
      ['env', 'nobody'],
    ])
      expect(await perf(args, one, io), args.join(' ')).toBe(2)
    expect(await perf(['run'], setting([]), io)).toBe(2)
    expect(errors).toContain('no suite named nobody; there are: a')
    expect(
      errors.some(error => error.startsWith('unknown command fly\nUsage: perf <command>')),
    ).toBe(true)
    expect(errors).toContain('a has the tiers short, full')
    expect(errors).toContain('two commits cannot be compared here: nothing prepares a checkout')
    expect(errors).toContain('no suite is registered')
  })

  it('lists the suites the changes since a commit may move, and prints a report again', async () => {
    const suites = [suiteOf('a', () => counts(10)), suiteOf('b', () => counts(10))]
    expect(await perf(['affected', '--base', 'main'], setting(suites), io)).toBe(0)
    expect(lines).toEqual(['a'])
    const out = join(scratch, 'out')
    await perf(['run', 'b', '--out', out], setting(suites), io)
    lines = []
    expect(await perf(['report', join(out, 'b.short')], setting(suites), io)).toBe(0)
    expect(lines[0]).toContain('# b (short): pass')
    expect(readFileSync(join(out, 'b.short', 'result.json'), 'utf8')).not.toContain(scratch)
  })

  describe('profile', () => {
    const UNITS = 8
    const growing = {
      nodes: [
        { id: 1, callFrame: { functionName: '(root)', url: '' }, children: [2, 3] },
        {
          id: 2,
          callFrame: { functionName: 'work', url: 'file:///checkout/packages/a/b/dist/w.js' },
        },
        { id: 3, callFrame: { functionName: '(idle)', url: '' } },
      ],
      startTime: 0,
      endTime: UNITS * 100_000,
      samples: Array.from({ length: UNITS }, () => [2, 3]).flat(),
      timeDeltas: Array.from({ length: UNITS }, (_, unit) => [
        unit === 0 ? 0 : 100_000 - unit * 1000,
        (unit + 1) * 1000,
      ]).flat(),
    }
    const marks = Array.from({ length: UNITS + 1 }, (_, unit) => 5000 + unit * 100)
    const profiled = (write: (into: string) => void): Suite => ({
      ...suiteOf('a', () => counts(10)),
      profile: (_tier, place, into) => {
        expect(existsSync(place.dataDirectory)).toBe(true)
        write(into)
        return Promise.resolve({ startedMs: 5000, marks })
      },
    })

    it('runs the suite with a place for the profiles, prints where the time grows and keeps the table beside them', async () => {
      const out = join(scratch, 'out')
      const suite = profiled(into => {
        writeFileSync(join(into, 'CPU.20261128.1.77.0.001.cpuprofile'), JSON.stringify(growing))
        writeFileSync(join(into, 'CPU.20261128.1.77.10.003.cpuprofile'), JSON.stringify(growing))
        writeFileSync(join(into, 'CPU.20261128.1.77.3.002.cpuprofile'), JSON.stringify(growing))
        writeFileSync(join(into, 'CPU.20261128.1.77.4.004.cpuprofile.partial'), 'cut short')
        writeFileSync(join(into, 'notes.txt'), 'not a profile')
      })
      expect(await perf(['profile', 'a', '--out', out], setting([suite]), io)).toBe(0)
      expect(lines[0]).toContain('units 2-4 against units 6-8')
      expect(lines[0]).toContain(
        [
          '| main | 3.0 | 7.0 | 4.0 |',
          '| thread 3 | 3.0 | 7.0 | 4.0 |',
          '| thread 10 | 3.0 | 7.0 | 4.0 |',
          '',
        ].join('\n'),
      )
      expect(lines[0]).toContain('| packages/a/b | 3.0 | 7.0 | 4.0 | 100.0% |')
      expect(lines[1]).toBe(`Profiles: ${join(out, 'profiles')}`)
      expect(readFileSync(join(out, 'attribution.md'), 'utf8')).toBe(`${lines[0] ?? ''}\n`)
      expect(readdirSync(join(scratch, 'data'))).toEqual([])
    })

    it('puts the profiles under the results when no place is named', async () => {
      const suite = profiled(into =>
        writeFileSync(join(into, 'CPU.1.1.77.0.001.cpuprofile'), JSON.stringify(growing)),
      )
      expect(await perf(['profile', 'a', '--tier', 'full'], setting([suite]), io)).toBe(0)
      expect(lines[1]).toBe(
        `Profiles: ${join(scratch, 'results', '2026-11-27T12-00-00-000Z', 'a.full.profile', 'profiles')}`,
      )
    })

    it('is blocked, with the reason, when the suite says so, leaves no profile, or the profile does not reach the run', async () => {
      const refusing: Suite = {
        ...suiteOf('a', () => counts(10)),
        profile: () => Promise.resolve({ state: 'blocked', reason: 'it restarts the server' }),
      }
      expect(await perf(['profile', 'a'], setting([refusing]), io)).toBe(2)
      const out = join(scratch, 'out')
      expect(await perf(['profile', 'a', '--out', out], setting([profiled(() => {})]), io)).toBe(2)
      const short = profiled(into =>
        writeFileSync(
          join(into, 'CPU.1.1.77.0.001.cpuprofile'),
          JSON.stringify({ ...growing, endTime: 100_000 }),
        ),
      )
      expect(await perf(['profile', 'a'], setting([short]), io)).toBe(2)
      expect(errors).toEqual([
        'a: it restarts the server',
        `a: the server left no profile in ${join(out, 'profiles')}`,
        'a: no profile reaches both windows',
      ])
    })

    it('takes exactly one suite that can run with a profile', async () => {
      const plain = suiteOf('a', () => counts(10))
      expect(await perf(['profile'], setting([plain]), io)).toBe(2)
      expect(await perf(['profile', 'a', 'b'], setting([plain]), io)).toBe(2)
      expect(await perf(['profile', 'a'], setting([plain]), io)).toBe(2)
      expect(await perf(['profile', 'z'], setting([plain]), io)).toBe(2)
      expect(errors).toEqual([
        'profile takes one suite',
        'profile takes one suite',
        'a has no way to run with a profile',
        'no suite named z; there are: a',
      ])
    })
  })
})
