import { describe, expect, it } from 'vitest'
import {
  attribute,
  attributionReport,
  type Attributed,
  type CpuProfile,
  type ProfiledRun,
} from '../src/index.ts'
import { seeded } from './support.ts'

const ROOT = '/repo'
const STARTED = 1_000_000
const IDLE: Stack = [['(idle)', '']]

type Stack = readonly (readonly [name: string, url: string])[]
type Sample = Readonly<{ stack: Stack; atMs: number }>

const inPackage = (member: string, file: string): string =>
  `file://${ROOT}/packages/${member}/dist/${file}`

function profileOf(samples: readonly Sample[], endMs: number, startMs = 0): CpuProfile {
  const nodes: {
    id: number
    callFrame: { functionName: string; url: string }
    children: number[]
  }[] = [{ id: 1, callFrame: { functionName: '(root)', url: '' }, children: [] }]
  const byPath = new Map<string, number>([['', 1]])
  const nodeOf = (stack: Stack): number => {
    let path = ''
    let parent = 1
    for (const [functionName, url] of stack) {
      path = `${path}/${functionName}@${url}`
      let id = byPath.get(path)
      if (id === undefined) {
        id = nodes.length + 1
        nodes.push({ id, callFrame: { functionName, url }, children: [] })
        nodes[parent - 1]?.children.push(id)
        byPath.set(path, id)
      }
      parent = id
    }
    return parent
  }
  const micros = (ms: number): number => Math.round(ms * 1000)
  const ordered = [...samples].sort((left, right) => left.atMs - right.atMs)
  let last = micros(startMs)
  const timeDeltas = ordered.map(sample => {
    const delta = micros(sample.atMs) - last
    last = micros(sample.atMs)
    return delta
  })
  return {
    nodes,
    startTime: micros(startMs),
    endTime: micros(endMs),
    samples: ordered.map(sample => nodeOf(sample.stack)),
    timeDeltas,
  }
}

type Work = Readonly<{ stack: Stack; ms: (unit: number) => number }>

function unitsOf(
  count: number,
  lengthMs: (unit: number) => number,
  works: readonly Work[],
  fromMs = 0,
): Readonly<{ marks: number[]; samples: Sample[]; endMs: number }> {
  const marks: number[] = []
  const samples: Sample[] = []
  let at = fromMs
  for (let unit = 1; unit <= count; unit += 1) {
    marks.push(STARTED + at - fromMs)
    let within = at
    for (const work of works) {
      samples.push({ stack: work.stack, atMs: within })
      within += work.ms(unit)
    }
    samples.push({ stack: IDLE, atMs: within })
    at += lengthMs(unit)
  }
  marks.push(STARTED + at - fromMs)
  return { marks, samples, endMs: at }
}

const runOf = (
  made: ReturnType<typeof unitsOf>,
  threads: ProfiledRun['threads'] = [
    { name: 'main', profile: profileOf(made.samples, made.endMs) },
  ],
): ProfiledRun => ({ root: ROOT, startedMs: STARTED, marks: made.marks, threads })

const attributed = (run: ProfiledRun, floor?: number): Attributed => {
  const verdict = attribute(run, floor === undefined ? {} : { floor })
  if (verdict.state !== 'attributed') throw new Error(verdict.reason)
  return verdict
}

const mainOf = (verdict: Attributed) => {
  const [main] = verdict.threads
  if (main === undefined) throw new Error('no thread was attributed')
  return main
}

const A: Stack = [['steady', inPackage('model/model-contract', 'replay.js')]]
const B: Stack = [['growing', inPackage('session/session-adapters', 'journal.js')]]
const SCOPED = `file://${ROOT}/node_modules/.pnpm/x@1/node_modules/@scope/name/lib/index.js`
const PLAIN = `file://${ROOT}/node_modules/.pnpm/kysely@1/node_modules/kysely/dist/index.js`

describe('where the processor time of a run grows, unit by unit', () => {
  it('takes the windows of the growth gate on two hundred units, and the narrowest ones on seven', () => {
    const long = unitsOf(200, () => 100, [{ stack: A, ms: () => 10 }])
    expect(attributed(runOf(long))).toMatchObject({
      early: { from: 11, to: 30 },
      late: { from: 181, to: 200 },
      floor: 0.02,
    })
    const least = unitsOf(7, () => 100, [{ stack: A, ms: unit => unit }])
    const verdict = attributed(runOf(least))
    expect(verdict).toMatchObject({ early: { from: 2, to: 4 }, late: { from: 5, to: 7 } })
    expect(mainOf(verdict).busy).toEqual({ early: 3, late: 6 })
  })

  it('shows no growth for a cost that is the same in every unit, although later units last longer', () => {
    const made = unitsOf(60, unit => 100 + unit * 10, [
      { stack: A, ms: () => 10 },
      { stack: B, ms: unit => unit },
    ])
    const main = mainOf(attributed(runOf(made)))
    expect(main.owners).toEqual([
      { owner: 'packages/session/session-adapters', early: 6.5, late: 57.5 },
      { owner: 'packages/model/model-contract', early: 10, late: 10 },
    ])
    expect(main.busy).toEqual({ early: 16.5, late: 67.5 })
  })

  it('splits the busy time among owners with nothing left over and nothing counted twice', () => {
    const next = seeded(20261128)
    const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T
    const names = ['a', 'b', 'c', '(garbage collector)', 'structuredClone', '(program)', '']
    const files = [
      '',
      'node:internal/worker',
      inPackage('agent/agent', 'loop.js'),
      inPackage('tool/tool', 'ledger.js'),
      PLAIN,
      SCOPED,
      'file:///elsewhere/thing.js',
    ]
    for (let trial = 0; trial < 200; trial += 1) {
      const works = Array.from({ length: 1 + Math.floor(next() * 6) }, () => {
        const base = Math.floor(next() * 10)
        return {
          stack: Array.from(
            { length: 1 + Math.floor(next() * 5) },
            () => [pick(names), pick(files)] as const,
          ),
          ms: (unit: number) => base + (unit % 3),
        }
      })
      const made = unitsOf(20, () => 100, works)
      for (const thread of attributed(runOf(made), 0).threads)
        for (const side of ['early', 'late'] as const) {
          const sum = thread.owners.reduce((total, one) => total + one[side], 0)
          expect(sum).toBeCloseTo(thread.busy[side], 6)
          expect(thread.busy[side]).toBeGreaterThan(0)
        }
    }
  })

  it('gives a frame of the runtime to the nearest frame above it with a file of its own, and keeps the collector apart', () => {
    const cloned: Stack = [
      ['load', inPackage('session/session-adapters', 'journal.js')],
      ['structuredClone', ''],
    ]
    const internal: Stack = [
      ['processTicks', 'node:internal/process/task_queues'],
      ['runMicrotasks', ''],
    ]
    const hashed: Stack = [
      ['digest', inPackage('model/model', 'digest.js')],
      ['update', 'node:internal/crypto/hash'],
      ['_update', ''],
    ]
    const made = unitsOf(20, () => 100, [
      { stack: cloned, ms: () => 4 },
      { stack: [['(garbage collector)', '']], ms: () => 3 },
      { stack: internal, ms: () => 2 },
      { stack: [['(program)', '']], ms: () => 1 },
      { stack: hashed, ms: () => 5 },
      { stack: [...hashed, ['(garbage collector)', '']], ms: () => 6 },
      { stack: [['native', '']], ms: () => 7 },
      { stack: [['(program)', inPackage('tool/tool', 'named-alike.js')]], ms: () => 8 },
    ])
    const main = mainOf(attributed(runOf(made), 0))
    expect(Object.fromEntries(main.owners.map(one => [one.owner, one.late]))).toEqual({
      'packages/session/session-adapters': 4,
      '(garbage collector)': 9,
      node: 2,
      '(program)': 1,
      'packages/model/model': 5,
      '(runtime)': 7,
      'packages/tool/tool': 8,
    })
    expect(main.busy.late).toBe(36)
  })

  it('names a dependency by its package, a file outside the checkout as elsewhere, and a file at the top by its folder', () => {
    const made = unitsOf(20, () => 100, [
      { stack: [['q', SCOPED]], ms: () => 1 },
      { stack: [['k', PLAIN]], ms: () => 2 },
      { stack: [['e', 'file:///elsewhere/thing.js']], ms: () => 3 },
      { stack: [['t', `file://${ROOT}/benchmarks/src/cli.ts`]], ms: () => 4 },
      { stack: [['s', `file://${ROOT}/scripts/tool.mjs`]], ms: () => 5 },
      { stack: [['r', `file://${ROOT}/top.mjs`]], ms: () => 6 },
      { stack: [['p', `${ROOT}/packages/a/b/src/plain-path.ts`]], ms: () => 7 },
      { stack: [['', '/repository/packages/a/b/dist/x.js']], ms: () => 8 },
    ])
    const main = mainOf(attributed(runOf(made), 0))
    expect(Object.fromEntries(main.owners.map(one => [one.owner, one.late]))).toEqual({
      'node_modules/@scope/name': 1,
      'node_modules/kysely': 2,
      '(elsewhere)': 11,
      benchmarks: 4,
      scripts: 5,
      'top.mjs': 6,
      'packages/a/b': 7,
    })
    const grown = unitsOf(20, () => 100, [
      { stack: [['q', SCOPED]], ms: unit => unit },
      { stack: [['e', 'file:///elsewhere/thing.js']], ms: unit => unit * 2 },
      { stack: [['', `file://${ROOT}/top.mjs`]], ms: unit => unit * 3 },
    ])
    expect(mainOf(attributed(runOf(grown), 0)).functions.map(one => one.name)).toEqual([
      '(anonymous)@top.mjs',
      'e@/elsewhere/thing.js',
      'q@node_modules/@scope/name/lib/index.js',
    ])
  })

  it('counts a function once for a sample, however often it is on the stack, with all it calls', () => {
    const file = inPackage('session/session-adapters', 'canonical.js')
    const nested: Stack = [
      ['commit', inPackage('session/session-adapters', 'journal.js')],
      ['canonical', file],
      ['canonical', file],
      ['stringify', ''],
    ]
    const made = unitsOf(20, () => 100, [{ stack: nested, ms: unit => unit }])
    expect(mainOf(attributed(runOf(made), 0)).functions).toEqual([
      { name: 'canonical@packages/session/session-adapters/dist/canonical.js', early: 3, late: 19 },
      { name: 'commit@packages/session/session-adapters/dist/journal.js', early: 3, late: 19 },
      { name: 'stringify@(native)', early: 3, late: 19 },
    ])
  })

  it('ranks owners and functions by how much they grow, lists every owner, and leaves out the functions that do not grow or grow under the floor', () => {
    const small: Stack = [['small', inPackage('tool/tool', 'ledger.js')]]
    const shrinking: Stack = [['shrinking', inPackage('agent/agent', 'loop.js')]]
    const edge: Stack = [['edge', inPackage('common/message', 'message.js')]]
    const made = unitsOf(40, () => 400, [
      { stack: A, ms: unit => unit / 2 },
      { stack: B, ms: unit => unit },
      { stack: small, ms: unit => 1 + unit / 1000 },
      { stack: shrinking, ms: unit => 50 - unit },
      { stack: edge, ms: unit => unit / 34 },
    ])
    const main = mainOf(attributed(runOf(made), 0.05))
    expect(main.busy.late - main.busy.early).toBeCloseTo(18.034, 6)
    expect(main.owners.map(one => one.owner)).toEqual([
      'packages/session/session-adapters',
      'packages/model/model-contract',
      'packages/common/message',
      'packages/tool/tool',
      'packages/agent/agent',
    ])
    expect(main.functions.map(one => one.name)).toEqual([
      'growing@packages/session/session-adapters/dist/journal.js',
      'steady@packages/model/model-contract/dist/replay.js',
      'edge@packages/common/message/dist/message.js',
    ])
    const flat = unitsOf(40, () => 400, [
      { stack: B, ms: () => 3 },
      { stack: A, ms: () => 3 },
    ])
    const level = mainOf(attributed(runOf(flat), 0))
    expect(level.functions).toEqual([])
    expect(level.owners.map(one => one.owner)).toEqual([
      'packages/model/model-contract',
      'packages/session/session-adapters',
    ])
  })

  it('lists no more than thirty functions', () => {
    const works = Array.from({ length: 35 }, (_, index) => ({
      stack: [[`f${String(index)}`, inPackage('a/b', 'many.js')]] as Stack,
      ms: (unit: number) => unit / 10,
    }))
    const made = unitsOf(20, () => 1000, works)
    expect(mainOf(attributed(runOf(made), 0)).functions).toHaveLength(30)
  })

  it('counts the last sample up to the end of the profile, and only what begins inside a window', () => {
    const profile: CpuProfile = {
      ...profileOf(
        [
          { stack: A, atMs: 150 },
          { stack: IDLE, atMs: 160 },
          { stack: A, atMs: 399 },
          { stack: B, atMs: 400 },
          { stack: IDLE, atMs: 420 },
          { stack: A, atMs: 690 },
        ],
        700,
      ),
    }
    const marks = Array.from({ length: 8 }, (_, unit) => STARTED + unit * 100)
    const main = mainOf(
      attributed(
        { root: ROOT, startedMs: STARTED, marks, threads: [{ name: 'main', profile }] },
        0,
      ),
    )
    expect(main.busy.early).toBeCloseTo(11 / 3, 9)
    expect(main.busy.late).toBeCloseTo(30 / 3, 9)
    expect(Object.fromEntries(main.owners.map(one => [one.owner, one.late * 3]))).toEqual({
      'packages/session/session-adapters': 20,
      'packages/model/model-contract': 10,
    })
  })

  it('reads every thread against one clock that begins where the earliest profile does, and says which thread does not reach the windows', () => {
    const made = unitsOf(20, () => 100, [{ stack: A, ms: () => 10 }], 5000)
    const writer = unitsOf(20, () => 100, [{ stack: B, ms: unit => unit }], 5000)
    const after = 5000 + 100
    const verdict = attributed(
      runOf(made, [
        { name: 'main', profile: profileOf(made.samples, made.endMs, 5000) },
        {
          name: 'writer',
          profile: profileOf(
            writer.samples.filter(sample => sample.atMs >= after),
            writer.endMs,
            after,
          ),
        },
        { name: 'short', profile: profileOf([{ stack: A, atMs: 5000 }], 5300, 5000) },
        {
          name: 'late',
          profile: profileOf(
            writer.samples.filter(sample => sample.atMs > after),
            writer.endMs,
            after + 0.001,
          ),
        },
      ]),
      0,
    )
    expect(verdict.threads.map(thread => [thread.name, thread.busy])).toEqual([
      ['main', { early: 10, late: 10 }],
      ['writer', { early: 3, late: 19 }],
    ])
    expect(verdict.uncovered).toEqual(['short', 'late'])
  })

  it('is blocked when it cannot place the windows, and refuses a floor that is not a share', () => {
    const made = unitsOf(20, () => 100, [{ stack: A, ms: () => 10 }])
    const run = runOf(made)
    expect(attribute({ ...run, marks: run.marks.slice(0, 7) })).toEqual({
      state: 'blocked',
      reason: 'requires at least 7 units, got 6',
    })
    expect(attribute({ ...run, marks: [] })).toEqual({
      state: 'blocked',
      reason: 'requires at least 7 units, got 0',
    })
    expect(attribute({ ...run, marks: [...run.marks].reverse() })).toEqual({
      state: 'blocked',
      reason: 'the marks of the units do not rise',
    })
    const twice = run.marks.map((mark, index) => (index === 3 ? (run.marks[2] ?? 0) : mark))
    expect(attribute({ ...run, marks: twice })).toMatchObject({ state: 'blocked' })
    const unknown = run.marks.map((mark, index) => (index === 3 ? Number.NaN : mark))
    expect(attribute({ ...run, marks: unknown })).toMatchObject({ state: 'blocked' })
    expect(attribute({ ...run, threads: [] })).toEqual({
      state: 'blocked',
      reason: 'no profile reaches both windows',
    })
    expect(attribute({ ...run, startedMs: STARTED + 10_000_000 })).toEqual({
      state: 'blocked',
      reason: 'no profile reaches both windows',
    })
    for (const floor of [-0.01, 1.01, Number.NaN])
      expect(() => attribute(run, { floor })).toThrow('floor must be a share between 0 and 1')
    expect(attribute(run, { floor: 1 })).toMatchObject({ state: 'attributed', floor: 1 })
    expect(attribute(run, { floor: 0 })).toMatchObject({ state: 'attributed', floor: 0 })
  })

  it('prints the threads, then for each thread that takes its share of the growth the owners and the functions', () => {
    const made = unitsOf(40, () => 200, [
      { stack: B, ms: unit => unit },
      { stack: A, ms: () => 10 },
      { stack: [['small', inPackage('tool/tool', 'ledger.js')]], ms: () => 0.2 },
      { stack: [['tiny', inPackage('agent/agent', 'loop.js')]], ms: () => 0.1 },
      { stack: [['near', inPackage('common/message', 'm.js')]], ms: unit => 0.1 + unit / 25 },
    ])
    const quiet = unitsOf(40, () => 200, [{ stack: A, ms: () => 1 }])
    const partly = unitsOf(40, () => 200, [{ stack: B, ms: unit => unit / 20 }])
    const verdict = attributed(
      runOf(made, [
        { name: 'main', profile: profileOf(made.samples, made.endMs) },
        { name: 'quiet', profile: profileOf(quiet.samples, quiet.endMs) },
        { name: 'partly', profile: profileOf(partly.samples, partly.endMs) },
        { name: 'cut', profile: profileOf([{ stack: A, atMs: 0 }], 300) },
        { name: 'cut too', profile: profileOf([{ stack: A, atMs: 0 }], 400) },
      ]),
    )
    expect(attributionReport(verdict)).toBe(
      [
        '## Where the processor time grows',
        '',
        'Milliseconds of one unit, units 3-6 against units 37-40. The owner of a sample is the nearest frame of its stack with a file of its own, not one of the runtime: the owners of a thread add up to its busy time. A function counts all it calls, so functions overlap. A thread that takes less than 2% of the growth is not broken down.',
        '',
        '| thread | early | late | more |',
        '| --- | --- | --- | --- |',
        '| main | 15.1 | 50.4 | 35.4 |',
        '| quiet | 1.0 | 1.0 | 0.0 |',
        '| partly | 0.2 | 1.9 | 1.7 |',
        '',
        '### main',
        '',
        '| owner | early | late | more | share of the growth |',
        '| --- | --- | --- | --- | --- |',
        '| packages/session/session-adapters | 4.5 | 38.5 | 34.0 | 96.2% |',
        '| packages/common/message | 0.3 | 1.6 | 1.4 | 3.8% |',
        '| packages/model/model-contract | 10.0 | 10.0 | 0.0 | 0.0% |',
        '| (2 others) | 0.3 | 0.3 | 0.0 | 0.0% |',
        '',
        '| function, with all it calls (2% of the growth and above) | early | late | more | share of the growth |',
        '| --- | --- | --- | --- | --- |',
        '| growing@packages/session/session-adapters/dist/journal.js | 4.5 | 38.5 | 34.0 | 96.2% |',
        '| near@packages/common/message/dist/m.js | 0.3 | 1.6 | 1.4 | 3.8% |',
        '',
        '### partly',
        '',
        '| owner | early | late | more | share of the growth |',
        '| --- | --- | --- | --- | --- |',
        '| packages/session/session-adapters | 0.2 | 1.9 | 1.7 | 100.0% |',
        '',
        '| function, with all it calls (2% of the growth and above) | early | late | more | share of the growth |',
        '| --- | --- | --- | --- | --- |',
        '| growing@packages/session/session-adapters/dist/journal.js | 0.2 | 1.9 | 1.7 | 100.0% |',
        '',
        'Threads whose profile does not reach both windows: cut, cut too.',
      ].join('\n'),
    )
  })

  it('shows an owner for how much it grows or for how much it takes in either window, and folds the rest', () => {
    const in_ = (member: string): Stack => [['f', inPackage(member, 'f.js')]]
    const made = unitsOf(40, () => 200, [
      { stack: in_('a/steady'), ms: () => 30 },
      { stack: in_('b/grower'), ms: unit => (unit > 20 ? 0.3 : 0) },
      { stack: in_('c/fading'), ms: unit => (unit > 20 ? 0.306 : 0.309) },
      { stack: in_('d/small'), ms: () => 0.21 },
    ])
    const text = attributionReport(attributed(runOf(made)))
    expect(text).toContain('| main | 30.5 | 30.8 | 0.3 |')
    expect(text).toContain('| packages/b/grower | 0.0 | 0.3 | 0.3 |')
    expect(text).toContain('| packages/a/steady | 30.0 | 30.0 | 0.0 |')
    expect(text).toContain('| packages/c/fading | 0.3 | 0.3 | -0.0 |')
    expect(text).toContain('| (1 other) | 0.2 | 0.2 | 0.0 |')
    expect(text).not.toContain('| packages/d/small |')
  })

  it('prints one other as one, a thread that does not grow without a share, and no line about threads when all reach', () => {
    const made = unitsOf(40, () => 200, [
      { stack: A, ms: () => 10 },
      { stack: [['tiny', inPackage('agent/agent', 'loop.js')]], ms: () => 0.04 },
    ])
    const text = attributionReport(attributed(runOf(made)))
    expect(text).toContain('| main | 10.0 | 10.0 | 0.0 |')
    expect(text).toContain('### main')
    expect(text).toContain('| packages/model/model-contract | 10.0 | 10.0 | 0.0 | - |')
    expect(text).toContain('| (1 other) | 0.0 | 0.0 | 0.0 | - |')
    expect(text).not.toContain('Threads whose profile')
    expect(text.endsWith('| --- | --- | --- | --- | --- |')).toBe(true)
  })
})
