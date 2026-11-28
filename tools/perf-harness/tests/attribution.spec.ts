import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  attribute,
  attributionReport,
  type Attributed,
  type CpuProfile,
  type ProfiledRun,
} from '../src/index.ts'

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
): Readonly<{ marks: number[]; samples: Sample[]; endMs: number }> {
  const marks: number[] = []
  const samples: Sample[] = []
  let at = 0
  for (let unit = 1; unit <= count; unit += 1) {
    marks.push(STARTED + at)
    let within = at
    for (const work of works) {
      samples.push({ stack: work.stack, atMs: within })
      within += work.ms(unit)
    }
    samples.push({ stack: IDLE, atMs: within })
    at += lengthMs(unit)
  }
  marks.push(STARTED + at)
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

const A: Stack = [['steady', inPackage('model/model-contract', 'replay.js')]]
const B: Stack = [['growing', inPackage('session/session-adapters', 'journal.js')]]

describe('where the processor time of a run grows, unit by unit', () => {
  it('takes the windows of the growth gate on two hundred units', () => {
    const made = unitsOf(200, () => 100, [{ stack: A, ms: () => 10 }])
    expect(attributed(runOf(made))).toMatchObject({
      early: { from: 11, to: 30 },
      late: { from: 181, to: 200 },
    })
  })

  it('shows no growth for a cost that is the same in every unit, although later units last longer', () => {
    const made = unitsOf(60, unit => 100 + unit * 10, [
      { stack: A, ms: () => 10 },
      { stack: B, ms: unit => unit },
    ])
    const [main] = attributed(runOf(made)).threads
    const owner = (name: string) => main?.owners.find(one => one.owner === name)
    expect(owner('packages/model/model-contract')).toMatchObject({ early: 10, late: 10 })
    expect(owner('packages/session/session-adapters')?.early).toBeCloseTo(6.5, 6)
    expect(owner('packages/session/session-adapters')?.late).toBeCloseTo(57.5, 6)
    expect(main?.busy.early).toBeCloseTo(16.5, 6)
    expect(main?.busy.late).toBeCloseTo(67.5, 6)
  })

  it('splits the busy time among owners with nothing left over and nothing counted twice', () => {
    const frame = fc.tuple(
      fc.constantFrom('a', 'b', 'c', '(garbage collector)', 'structuredClone'),
      fc.constantFrom(
        '',
        'node:internal/worker',
        inPackage('agent/agent', 'loop.js'),
        inPackage('tool/tool', 'ledger.js'),
        `file://${ROOT}/node_modules/.pnpm/kysely@1/node_modules/kysely/dist/index.js`,
        `file://${ROOT}/node_modules/.pnpm/x@1/node_modules/@scope/name/lib/index.js`,
        'file:///elsewhere/thing.js',
      ),
    )
    const work = fc.record({
      stack: fc.array(frame, { minLength: 1, maxLength: 5 }),
      ms: fc.integer({ min: 0, max: 9 }),
    })
    fc.assert(
      fc.property(fc.array(work, { minLength: 1, maxLength: 6 }), works => {
        const made = unitsOf(
          20,
          () => 100,
          works.map(one => ({ stack: one.stack, ms: unit => one.ms + (unit % 3) })),
        )
        for (const thread of attributed(runOf(made), 0).threads)
          for (const side of ['early', 'late'] as const) {
            const sum = thread.owners.reduce((total, one) => total + one[side], 0)
            expect(sum).toBeCloseTo(thread.busy[side], 6)
          }
      }),
      { numRuns: 200 },
    )
  })

  it('gives a native frame to the nearest frame above it that has a file, and keeps the collector apart', () => {
    const cloned: Stack = [
      ['load', inPackage('session/session-adapters', 'journal.js')],
      ['structuredClone', ''],
    ]
    const collected: Stack = [['(garbage collector)', '']]
    const internal: Stack = [
      ['processTicks', 'node:internal/process/task_queues'],
      ['runMicrotasks', ''],
    ]
    const hashed: Stack = [
      ['digest', inPackage('model/model', 'digest.js')],
      ['update', 'node:internal/crypto/hash'],
      ['_update', ''],
    ]
    const collecting: Stack = [...hashed, ['(garbage collector)', '']]
    const made = unitsOf(20, () => 100, [
      { stack: cloned, ms: () => 4 },
      { stack: collected, ms: () => 3 },
      { stack: internal, ms: () => 2 },
      { stack: [['(program)', '']], ms: () => 1 },
      { stack: hashed, ms: () => 5 },
      { stack: collecting, ms: () => 6 },
      { stack: [['native', '']], ms: () => 7 },
    ])
    const [main] = attributed(runOf(made), 0).threads
    expect(Object.fromEntries(main?.owners.map(one => [one.owner, one.late]) ?? [])).toEqual({
      'packages/session/session-adapters': 4,
      '(garbage collector)': 9,
      node: 2,
      '(program)': 1,
      'packages/model/model': 5,
      '(runtime)': 7,
    })
    expect(main?.busy.late).toBe(28)
  })

  it('names a dependency by its package, and a file outside the checkout as elsewhere', () => {
    const scoped = `file://${ROOT}/node_modules/.pnpm/x@1/node_modules/@scope/name/lib/index.js`
    const plain = `file://${ROOT}/node_modules/.pnpm/kysely@1/node_modules/kysely/dist/index.js`
    const made = unitsOf(20, () => 100, [
      { stack: [['q', scoped]], ms: () => 1 },
      { stack: [['k', plain]], ms: () => 2 },
      { stack: [['e', 'file:///elsewhere/thing.js']], ms: () => 3 },
      { stack: [['t', `file://${ROOT}/benchmarks/src/cli.ts`]], ms: () => 4 },
    ])
    const [main] = attributed(runOf(made), 0).threads
    expect(main?.owners.map(one => one.owner).sort()).toEqual([
      '(elsewhere)',
      'benchmarks',
      'node_modules/@scope/name',
      'node_modules/kysely',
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
    const [main] = attributed(runOf(made), 0).threads
    const named = (name: string) => main?.functions.find(one => one.name === name)
    expect(named('canonical@packages/session/session-adapters/dist/canonical.js')).toMatchObject({
      early: 3,
      late: 19,
    })
    expect(named('commit@packages/session/session-adapters/dist/journal.js')?.late).toBe(19)
    expect(named('stringify@(native)')?.late).toBe(19)
  })

  it('lists the functions that grow, most first, and leaves out those under the floor', () => {
    const small: Stack = [['small', inPackage('tool/tool', 'ledger.js')]]
    const made = unitsOf(40, () => 200, [
      { stack: B, ms: unit => unit },
      { stack: A, ms: unit => unit / 2 },
      { stack: small, ms: unit => 1 + unit / 1000 },
    ])
    const [main] = attributed(runOf(made), 0.02).threads
    expect(main?.functions.map(one => one.name)).toEqual([
      'growing@packages/session/session-adapters/dist/journal.js',
      'steady@packages/model/model-contract/dist/replay.js',
    ])
    expect(main?.owners.map(one => one.owner)).toContain('packages/tool/tool')
  })

  it('reads every thread against the same clock, and says which thread does not reach the windows', () => {
    const made = unitsOf(20, () => 100, [{ stack: A, ms: () => 10 }])
    const writer = unitsOf(20, () => 100, [{ stack: B, ms: unit => unit }])
    const late = profileOf(writer.samples, writer.endMs)
    const short = profileOf([{ stack: A, atMs: 0 }], 300)
    const verdict = attributed(
      runOf(made, [
        { name: 'main', profile: profileOf(made.samples, made.endMs) },
        { name: 'writer', profile: late },
        { name: 'short', profile: short },
      ]),
      0,
    )
    expect(verdict.threads.map(thread => thread.name)).toEqual(['main', 'writer'])
    expect(verdict.uncovered).toEqual(['short'])
    expect(verdict.threads[1]?.busy).toEqual({ early: 3, late: 19 })
  })

  it('is blocked when it cannot place the windows', () => {
    const made = unitsOf(20, () => 100, [{ stack: A, ms: () => 10 }])
    const run = runOf(made)
    expect(attribute({ ...run, marks: run.marks.slice(0, 7) }, {})).toEqual({
      state: 'blocked',
      reason: 'requires at least 7 units, got 6',
    })
    expect(attribute({ ...run, marks: [...run.marks].reverse() }, {})).toEqual({
      state: 'blocked',
      reason: 'the marks of the units do not rise',
    })
    expect(attribute({ ...run, threads: [] }, {})).toEqual({
      state: 'blocked',
      reason: 'no profile reaches both windows',
    })
    expect(attribute({ ...run, startedMs: STARTED + 10_000_000 }, {})).toEqual({
      state: 'blocked',
      reason: 'no profile reaches both windows',
    })
    expect(() => attribute(run, { floor: -1 })).toThrow('floor must be a share between 0 and 1')
  })

  it('prints the busy time, the owners above the floor with their share of the growth, and the functions', () => {
    const made = unitsOf(40, () => 200, [
      { stack: B, ms: unit => unit },
      { stack: A, ms: () => 10 },
      { stack: [['small', inPackage('tool/tool', 'ledger.js')]], ms: () => 0.2 },
      { stack: [['tiny', inPackage('agent/agent', 'loop.js')]], ms: () => 0.1 },
    ])
    const quiet = unitsOf(40, () => 200, [{ stack: A, ms: () => 1 }])
    const text = attributionReport(
      attributed(
        runOf(made, [
          { name: 'main', profile: profileOf(made.samples, made.endMs) },
          { name: 'quiet', profile: profileOf(quiet.samples, quiet.endMs) },
        ]),
      ),
    )
    expect(text).toContain('units 3-6 against units 37-40')
    expect(text).toContain('| main | 14.8 | 48.8 | 34.0 |')
    expect(text).toContain('| quiet | 1.0 | 1.0 | 0.0 |')
    expect(text).not.toContain('### quiet')
    expect(text).toContain('| (2 others) | 0.3 | 0.3 | 0.0 | 0.0% |')
    expect(text).not.toContain('| packages/tool/tool |')
    expect(text).toContain('| packages/session/session-adapters | 4.5 | 38.5 | 34.0 | 100.0% |')
    expect(text).toContain('| packages/model/model-contract | 10.0 | 10.0 | 0.0 | 0.0% |')
    expect(text).toContain(
      '| growing@packages/session/session-adapters/dist/journal.js | 4.5 | 38.5 | 34.0 | 100.0% |',
    )
    expect(text).not.toContain('| steady@')
  })
})
