import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FACILITY, writeResult, type Reading, type Result } from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import {
  cacheStatsCommand,
  journeysFile,
  sessionsFile,
  type SessionsReference,
} from '../src/cache-stats-command.ts'
import {
  QUANTITIES,
  journeysCompared,
  journeysPage,
  runOf,
  unlike,
  type JourneyRun,
} from '../src/suites/cache-journeys.ts'
import { accountsGate } from '../src/suites/cache.ts'
import { comparedPage, fewPage, pageOf } from '../src/suites/cache-stats-report.ts'
import { sessionsOf } from '../src/suites/cache-stats.ts'

const io = () => {
  const lines: string[] = []
  return {
    lines,
    out: (line: string) => void lines.push(line),
    err: (line: string) => void lines.push(`! ${line}`),
  }
}

const count = (name: string, value: number): Reading => ({
  name,
  kind: 'count',
  unit: 'tokens',
  value,
})

/** One session of one request, as the cache suite names its readings. */
const session = (name: string, read: number, lost: number): readonly Reading[] => [
  count(`tokens of the request, ${name}, request 1`, read + lost),
  count(`cache read, ${name}, request 1`, read),
  count(`cache lost for a reason given, ${name}, request 1`, lost),
  count(`cache lost for no reason given, ${name}, request 1`, 0),
]

const SESSIONS = ['sample 1: a', 'sample 2: b', 'sample 3: c'] as const

function result(commit: string, more: number, workload = 'wl-one', suite = 'cache'): Result {
  return {
    schema: 1,
    facility: FACILITY,
    suite,
    tier: 'sample',
    ids: { workload, assembly: 'asm-one', config: 'cfg-one' },
    readings: SESSIONS.flatMap((name, at) =>
      session(name, 700 + 100 * at + more, 300 - 100 * at - more),
    ),
    gates: [],
    controls: [],
    digests: [],
    limits: [],
    environment: { subject: { commit, dirty: false } },
  } as unknown as Result
}

const page = (of: Result) => sessionsOf(of.readings)

function scratchOf<T>(run: (scratch: string) => T): T {
  const scratch = mkdtempSync(join(tmpdir(), 'cache-stats-'))
  try {
    return run(scratch)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const keptIn = (scratch: string): string => join(scratch, 'references')

describe('the statistics of a result against a base', () => {
  const BASE = result('aaaaaaaaaaaa1111', 0)
  const CANDIDATE = result('bbbbbbbbbbbb2222', 50)

  it('compares two result directories session by session', () => {
    scratchOf(scratch => {
      const [base, candidate] = [join(scratch, 'base'), join(scratch, 'candidate')]
      writeResult(base, BASE)
      writeResult(candidate, CANDIDATE)
      const told = io()
      expect(cacheStatsCommand([candidate, base], told, keptIn(scratch))).toBe(0)
      expect(told.lines).toEqual([
        pageOf(page(BASE), `Base: sample at aaaaaaaaaa (${base})`),
        pageOf(page(CANDIDATE), `Candidate: sample at bbbbbbbbbb (${candidate})`),
        comparedPage(page(BASE), page(CANDIDATE)),
      ])
      expect(told.lines[2]).toContain('**+5.00 points**')
    })
  })

  it('keeps the sessions of a result, and takes those kept for the tier as the base where none is given', () => {
    scratchOf(scratch => {
      const references = keptIn(scratch)
      const [base, candidate] = [join(scratch, 'base'), join(scratch, 'candidate')]
      writeResult(base, BASE)
      writeResult(candidate, CANDIDATE)
      const first = io()
      expect(cacheStatsCommand([base, '--write-reference'], first, references)).toBe(0)
      const file = sessionsFile(references, 'sample')
      expect(first.lines).toEqual([
        pageOf(page(BASE), `sample at aaaaaaaaaa (${base})`),
        '- No sessions are kept for the tier sample: nothing to compare with.',
        `Reference: ${file}`,
      ])
      const kept: SessionsReference = {
        schema: 1,
        tier: 'sample',
        commit: 'aaaaaaaaaaaa1111',
        workload: 'wl-one',
        sessions: page(BASE),
      }
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(kept)
      const later = io()
      expect(cacheStatsCommand([candidate], later, references)).toBe(0)
      expect(later.lines).toEqual([
        pageOf(page(BASE), 'Base: the sessions kept, measured at aaaaaaaaaa'),
        pageOf(page(CANDIDATE), `Candidate: sample at bbbbbbbbbb (${candidate})`),
        comparedPage(page(BASE), page(CANDIDATE)),
      ])
      expect(later.lines[2]).toContain('**+5.00 points**')
    })
  })

  it('compares with no sessions of another workload, and keeps none of a tree with changes not committed', () => {
    scratchOf(scratch => {
      const references = keptIn(scratch)
      const [other, candidate, dirty] = [
        join(scratch, 'other'),
        join(scratch, 'candidate'),
        join(scratch, 'dirty'),
      ]
      writeResult(other, result('aaaaaaaaaaaa1111', 0, 'wl-other'))
      writeResult(candidate, CANDIDATE)
      expect(cacheStatsCommand([other, '--write-reference'], io(), references)).toBe(0)
      const told = io()
      expect(cacheStatsCommand([candidate], told, references)).toBe(0)
      expect(told.lines).toEqual([
        pageOf(page(CANDIDATE), `sample at bbbbbbbbbb (${candidate})`),
        '- The sessions kept for the tier sample are of another workload (wl-other, this result wl-one): not compared.',
      ])
      const subject = { commit: 'bbbbbbbbbbbb2222', dirty: true }
      writeResult(dirty, { ...CANDIDATE, environment: { subject } } as unknown as Result)
      const refused = io()
      expect(cacheStatsCommand([dirty, '--write-reference'], refused, references)).toBe(2)
      expect(refused.lines.at(-1)).toBe('! not kept: the result is of no clean commit')
      const kept = JSON.parse(readFileSync(sessionsFile(references, 'sample'), 'utf8'))
      expect((kept as SessionsReference).workload).toBe('wl-other')
    })
  })

  it('keeps no sessions of a result whose books do not agree, and names the sessions', () => {
    scratchOf(scratch => {
      const references = keptIn(scratch)
      const [good, apart] = [join(scratch, 'good'), join(scratch, 'apart')]
      const gate = (scenario: string, state: string) => ({
        name: accountsGate(scenario),
        from: 'the accounts',
        state,
        detail: '35 requests, 36 accounts',
      })
      const gates = [
        gate('sample 1: a', 'pass'),
        gate('sample 2: b', 'blocked'),
        { name: 'another gate', from: 'x', state: 'fail', detail: 'x' },
      ]
      writeResult(good, { ...BASE, gates: [gates[0], gates[2]] } as unknown as Result)
      writeResult(apart, { ...BASE, gates } as unknown as Result)
      expect(cacheStatsCommand([good, '--write-reference'], io(), references)).toBe(0)
      const kept = readFileSync(sessionsFile(references, 'sample'), 'utf8')
      const refused = io()
      expect(cacheStatsCommand([apart, '--write-reference'], refused, references)).toBe(2)
      expect(refused.lines.at(-1)).toBe(
        '! not kept: the two books do not agree for sample 2: b (35 requests, 36 accounts)',
      )
      expect(readFileSync(sessionsFile(references, 'sample'), 'utf8')).toBe(kept)
    })
  })

  it('answers 2 and says why on wrong use, on a directory without a result, and on a result of another suite', () => {
    scratchOf(scratch => {
      const [base, other] = [join(scratch, 'base'), join(scratch, 'other')]
      writeResult(base, BASE)
      writeResult(other, result('cccccccccccc3333', 0, 'wl-one', 'multi-step'))
      for (const args of [
        [],
        ['--write-reference'],
        [base, base, base],
        [base, '--out'],
        ['--journeys'],
        ['--few', 'x'],
      ]) {
        const told = io()
        expect(cacheStatsCommand(args, told, keptIn(scratch))).toBe(2)
        expect(told.lines[0]).toContain('! usage: perf cache-stats <result directory>')
      }
      const missing = io()
      expect(cacheStatsCommand([join(scratch, 'none')], missing, keptIn(scratch))).toBe(2)
      expect(missing.lines).toEqual([`! no readable result.json in ${join(scratch, 'none')}`])
      for (const args of [[other], [base, other]]) {
        const told = io()
        expect(cacheStatsCommand(args, told, keptIn(scratch))).toBe(2)
        expect(told.lines).toEqual([`! ${other} holds a result of multi-step, not of cache`])
      }
    })
  })

  it('gives the interval of a handful of shares, and refuses what is no share', () => {
    const told = io()
    expect(
      cacheStatsCommand(['--few', 'a journey', '0.92', '0.93', '0.94'], told, keptIn('/')),
    ).toBe(0)
    expect(told.lines).toEqual([fewPage('a journey', [0.92, 0.93, 0.94])])
    const refused = io()
    expect(cacheStatsCommand(['--few', 'a journey', '0.92', '93'], refused, keptIn('/'))).toBe(2)
    expect(refused.lines).toEqual(['! each repetition is a share between 0 and 1'])
  })
})

const OPTIONS = { triggerPercent: '30', files: 24, keepAlive: null }

/** What `live-journey` leaves of one walk: only what the statistics read. */
function walk(efficiency: number, lost: number, more: Readonly<Record<string, unknown>> = {}) {
  return {
    commit: 'dddddddddddd4444',
    model: 'a/model',
    outcome: 'walked',
    options: OPTIONS,
    requests: [{ at: '2026-12-12T04:03:22.743Z' }],
    readings: [
      { name: 'hit efficiency', value: efficiency },
      { name: 'hit efficiency, the session itself', value: 0.96 },
      { name: 'cache lost for a reason given', value: lost },
      { name: 'cache lost as expired', value: 0 },
      { name: 'cache lost to the upstream', value: 0 },
      { name: 'cache lost for no reason given', value: 0 },
      { name: 'cache written', value: 400_000 + lost },
      { name: 'requests', value: 33 },
      { name: 'read by the first request of the forked session', value: 200_000 },
      { name: 'left to it by the call it continues', value: 200_000 },
      { name: 'keep-alives, cost USD, those with an account', value: 0.25 },
      { name: 'cost reported by the upstream, USD', value: 0.95 },
    ],
    ...more,
  }
}

function walked(scratch: string, name: string, journey: unknown): string {
  const directory = join(scratch, name)
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'journey.json'), JSON.stringify(journey))
  return directory
}

const BEFORE = [walk(0.923, 419_000), walk(0.927, 419_500), walk(0.931, 395_000)]
const AFTER = [walk(0.9656, 199_700), walk(0.9642, 199_900), walk(0.9657, 200_100)]

describe('a walk of the real journey', () => {
  it('is read from the directory it was left in, with the day it was walked and what it was run with', () => {
    scratchOf(scratch => {
      const run = runOf(walked(scratch, 'one', AFTER[0])) as JourneyRun
      expect([run.commit, run.model, run.walkedOn, run.options]).toEqual([
        'dddddddddddd4444',
        'a/model',
        '2026-12-12',
        OPTIONS,
      ])
      expect(QUANTITIES.map(quantity => [quantity.name, quantity.of(run.readings)])).toEqual([
        ['hit efficiency', 0.9656],
        ['hit efficiency, the session itself', 0.96],
        ['cache lost, of every kind', 199_700],
        ['cache written', 599_700],
        ['share read by the first request of the forked session', 1],
        ['cost less the keep-alives, USD', 0.95 - 0.25],
      ])
    })
  })

  it('is none where the directory holds no journey or the journey did not reach its end', () => {
    scratchOf(scratch => {
      expect(runOf(join(scratch, 'none'))).toEqual({
        refused: `no readable journey.json in ${join(scratch, 'none')}`,
      })
      const stopped = walked(scratch, 'stopped', walk(0.9, 1, { outcome: 'stopped at the budget' }))
      expect(runOf(stopped)).toEqual({
        refused: `the journey in ${stopped} ended stopped at the budget`,
      })
    })
  })

  it('gives no value of a quantity whose readings a walk lacks', () => {
    const run = {
      readings: { 'hit efficiency': 0.9, 'cache lost as expired': 0 },
    } as unknown as JourneyRun
    expect(QUANTITIES.map(quantity => quantity.of(run.readings))).toEqual([
      0.9,
      null,
      null,
      null,
      null,
      null,
    ])
  })
})

describe('the walks of two versions', () => {
  const runs = (walks: readonly unknown[]): JourneyRun[] =>
    scratchOf(scratch =>
      walks.map((each, at) => runOf(walked(scratch, String(at), each)) as JourneyRun),
    )

  it('are told walk by walk, with the mean and the interval of each reading', () => {
    const told = journeysPage('Candidate', runs(AFTER))
    expect(told).toContain('## Candidate: 3 walked at dddddddddd on a/model')
    expect(told).toContain('- Requests of each: 33, 33, 33.')
    expect(told).toContain('- Walks with a loss for no reason given: **0 of 3**.')
    expect(told).toContain('| hit efficiency | 96.6%, 96.4%, 96.6% | 96.5% | 96.3% to 96.7% |')
    expect(told).toContain(
      '| cache lost, of every kind | 199,700, 199,900, 200,100 | 199,900 | 199,403 to 200,397 |',
    )
    expect(told).toContain(
      '| cost less the keep-alives, USD | 0.7000, 0.7000, 0.7000 | 0.7000 | 0.7000 to 0.7000 |',
    )
  })

  it('are compared reading by reading, and a difference whose interval holds nought is not called better or worse', () => {
    const told = journeysCompared(runs(BEFORE), runs(AFTER))
    expect(told).toContain('| hit efficiency | 92.7% of 3 | 96.5% of 3 | +3.82 points |')
    expect(told).toMatch(/\| hit efficiency \|.*\| 0\.1000 \| higher \|/u)
    expect(told).toMatch(
      /\| cache lost, of every kind \| 411,167 of 3 \| 199,900 of 3 \| -211,267 \|.*\| lower \|/u,
    )
    expect(told).toMatch(
      /\| hit efficiency, the session itself \|.*\| \+0\.00 points \|.*\| 1\.0000 \| no difference shown \|/u,
    )
  })

  it('are not compared where they ran on another model or with other options', () => {
    const other = runs([walk(0.9, 1, { model: 'another/model' })])
    expect(unlike(runs(BEFORE), other)).toBe(
      'the walks ran on different models: "a/model", "another/model"',
    )
    const warm = runs([walk(0.9, 1, { options: { ...OPTIONS, files: 12 } })])
    expect(journeysCompared(runs(BEFORE), warm)).toContain(
      '- Not compared: the walks ran with different options: {"triggerPercent":"30","files":24,"keepAlive":null} and {"triggerPercent":"30","files":12,"keepAlive":null}.',
    )
    const unrecorded = runs([walk(0.9, 1, { options: undefined })])
    expect(unlike(runs(BEFORE), unrecorded)).toBeNull()
  })
})

describe('the statistics of the walks of the real journey', () => {
  it('compares the walks given with those given against them', () => {
    scratchOf(scratch => {
      const before = BEFORE.map((each, at) => walked(scratch, `before-${String(at)}`, each))
      const after = AFTER.map((each, at) => walked(scratch, `after-${String(at)}`, each))
      const told = io()
      const code = cacheStatsCommand(
        ['--journeys', ...after, '--against', ...before],
        told,
        keptIn(scratch),
      )
      const [from, to] = [before, after].map(each =>
        each.map(directory => runOf(directory) as JourneyRun),
      )
      expect([code, told.lines]).toEqual([
        0,
        [
          journeysPage('Base', from as JourneyRun[]),
          journeysPage('Candidate', to as JourneyRun[]),
          journeysCompared(from as JourneyRun[], to as JourneyRun[]),
        ],
      ])
    })
  })

  it('keeps the walks as what later ones are compared with, and compares with those kept where none is given', () => {
    scratchOf(scratch => {
      const references = keptIn(scratch)
      const before = BEFORE.map((each, at) => walked(scratch, `before-${String(at)}`, each))
      const after = AFTER.map((each, at) => walked(scratch, `after-${String(at)}`, each))
      const first = io()
      expect(
        cacheStatsCommand(['--journeys', ...before, '--write-reference'], first, references),
      ).toBe(0)
      const from = before.map(directory => runOf(directory) as JourneyRun)
      expect(first.lines).toEqual([
        journeysPage('The journeys', from),
        `Reference: ${journeysFile(references)}`,
      ])
      expect(JSON.parse(readFileSync(journeysFile(references), 'utf8'))).toEqual({
        schema: 1,
        runs: from,
      })
      const later = io()
      expect(cacheStatsCommand(['--journeys', ...after], later, references)).toBe(0)
      const to = after.map(directory => runOf(directory) as JourneyRun)
      expect(later.lines).toEqual([
        journeysPage('Base, the walks kept', from),
        journeysPage('Candidate', to),
        journeysCompared(from, to),
      ])
    })
  })

  it('keeps no single walk and no walks that are not one journey, and answers 2 on a walk it cannot read', () => {
    scratchOf(scratch => {
      const references = keptIn(scratch)
      const one = walked(scratch, 'one', AFTER[0])
      const other = walked(scratch, 'other', walk(0.9, 1, { model: 'another/model' }))
      const single = io()
      expect(cacheStatsCommand(['--journeys', one, '--write-reference'], single, references)).toBe(
        2,
      )
      expect(single.lines.at(-1)).toBe('! not kept: one walk gives no interval')
      const mixed = io()
      expect(
        cacheStatsCommand(['--journeys', one, other, '--write-reference'], mixed, references),
      ).toBe(2)
      expect(mixed.lines.at(-1)).toBe(
        '! not kept: the walks ran on different models: "a/model", "another/model"',
      )
      const missing = io()
      expect(cacheStatsCommand(['--journeys', join(scratch, 'none')], missing, references)).toBe(2)
      expect(missing.lines).toEqual([`! no readable journey.json in ${join(scratch, 'none')}`])
      const bare = io()
      expect(cacheStatsCommand(['--journeys', one, '--against'], bare, references)).toBe(2)
      expect(bare.lines[0]).toContain('! usage: perf cache-stats')
    })
  })
})
