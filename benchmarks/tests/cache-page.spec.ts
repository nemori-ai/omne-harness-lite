import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  FACILITY,
  writeResult,
  type Gate,
  type Reading,
  type Result,
} from '@omne-harness/perf-harness'
import { describe, expect, it } from 'vitest'
import { cachePage, cachePageCommand } from '../src/cache-page.ts'

const count = (name: string, value: number): Reading => ({
  name,
  kind: 'count',
  unit: 'tokens',
  value,
})
const ratio = (name: string, value: number): Reading => ({ name, kind: 'ratio', unit: '', value })

type Request = Readonly<{
  read: number
  written: number
  declared?: number
  expired?: number
  unexplained?: number
}>

/** The readings the cache suite gives of one scenario: the account of each request, then its two ratios. */
function scenario(name: string, requests: readonly Request[], cost: number): readonly Reading[] {
  const each = requests.flatMap((request, index) => {
    const at = `${name}, request ${String(index + 1)}`
    return [
      count(`tokens of the request, ${at}`, request.read + request.written),
      count(`cache read, ${at}`, request.read),
      count(`cache written, ${at}`, request.written),
      count(`cache lost for a reason given, ${at}`, request.declared ?? 0),
      count(`cache lost as expired, ${at}`, request.expired ?? 0),
      count(`cache lost to the upstream, ${at}`, 0),
      count(`cache lost for no reason given, ${at}`, request.unexplained ?? 0),
    ]
  })
  const read = requests.reduce((sum, request) => sum + request.read, 0)
  const lost = requests.reduce(
    (sum, request) =>
      sum + (request.declared ?? 0) + (request.expired ?? 0) + (request.unexplained ?? 0),
    0,
  )
  return [
    ...each,
    ratio(`hit efficiency, ${name}`, read / (read + lost)),
    ratio(`relative cost in input tokens, ${name}`, cost),
  ]
}

const PASS: Gate = { name: 'a gate', from: 'somewhere', state: 'pass', detail: 'as expected' }

function result(commit: string, readings: readonly Reading[], gates: readonly Gate[]): Result {
  return {
    schema: 1,
    facility: FACILITY,
    suite: 'cache',
    tier: 'short',
    readings,
    gates,
    controls: [],
    digests: [],
    limits: ['The upstream is a simulation.'],
    environment: { subject: { commit, dirty: false } },
  } as unknown as Result
}

const BASE = result(
  'aaaa111',
  [
    ...scenario(
      'extension',
      [
        { read: 0, written: 1000 },
        { read: 1000, written: 300 },
      ],
      2400,
    ),
    ...scenario(
      'fork',
      [
        { read: 0, written: 1000 },
        { read: 0, written: 1100, declared: 1000 },
      ],
      4200,
    ),
  ],
  [PASS, PASS],
)
const CANDIDATE = result(
  'bbbb222',
  [
    ...scenario(
      'extension',
      [
        { read: 0, written: 1000 },
        { read: 1000, written: 300 },
      ],
      2400,
    ),
    ...scenario(
      'fork',
      [
        { read: 0, written: 1000 },
        { read: 1000, written: 100 },
      ],
      2300,
    ),
    ...scenario('expiry', [{ read: 0, written: 500, expired: 400 }], 1000),
  ],
  [PASS, { ...PASS, name: 'another', state: 'fail', detail: 'measured 3, expected 0' }],
)

const cells = (page: string, row: string): string[] => {
  const found = new RegExp(`<tr><th scope="row">${row}</th>(.*?)</tr>`, 'u').exec(page)
  if (found === null) throw new Error(`no row ${row}`)
  return [...(found[1] ?? '').matchAll(/<td[^>]*>(.*?)<\/td>/gu)].map(cell => cell[1] ?? '')
}

describe('the page that lays two results of the cache suite side by side', () => {
  it('names the two commits, and says how each came out and how many of its gates passed', () => {
    const page = cachePage(BASE, CANDIDATE)
    expect(page.startsWith('<!doctype html>')).toBe(true)
    expect(page).toContain('<title>cache (short): aaaa111 against bbbb222</title>')
    expect(page).toContain('<li>Base <code>aaaa111</code>: pass, 2 of 2 gates passed</li>')
    expect(page).toContain(
      '<li>Candidate <code>bbbb222</code>: fail, 1 of 2 gates passed, 1 failed: another (measured 3, expected 0)</li>',
    )
  })

  it('gives for every scenario the hit efficiency, each kind of loss and the relative cost of both sides, and the change', () => {
    const page = cachePage(BASE, CANDIDATE)
    // efficiency, lost for a reason given, as expired, to the upstream, for no reason given, written, relative cost
    expect(cells(page, 'extension')).toEqual([
      '100.0%',
      '100.0%',
      '0.0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '1300',
      '1300',
      '2400',
      '2400',
      '0.0%',
    ])
    expect(cells(page, 'fork')).toEqual([
      '0.0%',
      '100.0%',
      '+100.0',
      '1000',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '0',
      '2100',
      '1100',
      '4200',
      '2300',
      '-45.2%',
    ])
  })

  it('leaves the side of a scenario only one result walked empty, and sums the scenarios both walked', () => {
    const page = cachePage(BASE, CANDIDATE)
    expect(cells(page, 'expiry')).toEqual([
      '',
      '0.0%',
      '',
      '',
      '0',
      '',
      '400',
      '',
      '0',
      '',
      '0',
      '',
      '500',
      '',
      '1000',
      '',
    ])
    // Read 1000 of 2000 readable on the base, 2000 of 2000 on the candidate.
    expect(cells(page, 'both walked').slice(0, 4)).toEqual(['50.0%', '100.0%', '+50.0', '1000'])
    expect(cells(page, 'both walked').slice(-3)).toEqual(['6600', '4700', '-28.8%'])
  })

  it('says so when a side could not be measured, and still gives the other', () => {
    const stopped = result(
      'aaaa111',
      [],
      [
        {
          name: 'the suite ran to its end',
          from: 'the workload itself',
          state: 'blocked',
          detail: 'the lab ended with 2: <script> names "cache"',
        },
      ],
    )
    const page = cachePage(stopped, CANDIDATE)
    expect(page).toContain(
      '<li>Base <code>aaaa111</code>: blocked, 0 of 1 gates passed, 1 blocked: the suite ran to its end (the lab ended with 2: &lt;script&gt; names &quot;cache&quot;)</li>',
    )
    expect(cells(page, 'fork').slice(0, 3)).toEqual(['', '100.0%', ''])
    expect(page).not.toContain('both walked')
  })

  it('shows the first ten characters of a commit, and says unknown of one that is not known', () => {
    const long = result('0123456789abcdef0123456789abcdef01234567', BASE.readings, [PASS])
    expect(cachePage(long, CANDIDATE)).toContain(
      '<title>cache (short): 0123456789 against bbbb222</title>',
    )
    const lost = {
      ...BASE,
      environment: { subject: { commit: { unknown: 'no git here' }, dirty: false } },
    } as unknown as Result
    expect(cachePage(lost, CANDIDATE)).toContain('<li>Base <code>unknown</code>: pass')
  })

  it('carries what the readings do not cover', () => {
    expect(cachePage(BASE, CANDIDATE)).toContain('<li>The upstream is a simulation.</li>')
  })

  it('has a row for each scenario either side walked, the ones of the candidate first, then the sum', () => {
    const rows = [...cachePage(BASE, CANDIDATE).matchAll(/<tr><th scope="row">(.*?)<\/th>/gu)]
    expect(rows.map(row => row[1])).toEqual(['extension', 'fork', 'expiry', 'both walked'])
  })

  it('signs a change for the worse, and leaves the side of the candidate empty where only the base walked', () => {
    const page = cachePage(CANDIDATE, BASE)
    expect(cells(page, 'fork').slice(0, 3)).toEqual(['100.0%', '0.0%', '-100.0'])
    expect(cells(page, 'expiry').slice(0, 5)).toEqual(['0.0%', '', '', '0', ''])
  })

  it('names the first five of the gates that did not pass and counts the rest', () => {
    const failing = (count: number): Gate[] =>
      Array.from({ length: count }, (_, at) => ({
        ...PASS,
        name: `g${String(at + 1)}`,
        state: 'fail',
        detail: 'a & b',
      }))
    const five = 'g1 (a &amp; b); g2 (a &amp; b); g3 (a &amp; b); g4 (a &amp; b); g5 (a &amp; b)'
    expect(cachePage(BASE, result('bbbb222', [], failing(5)))).toContain(
      `<li>Candidate <code>bbbb222</code>: fail, 0 of 5 gates passed, 5 failed: ${five}</li>`,
    )
    expect(cachePage(BASE, result('bbbb222', [], failing(6)))).toContain(
      `<li>Candidate <code>bbbb222</code>: fail, 0 of 6 gates passed, 6 failed: ${five}, and 1 more</li>`,
    )
  })

  it('is one table under a head of two rows, a pair of columns for each quantity, between a title and what is not covered', () => {
    const none = result('aaaa111', [], [PASS])
    const lines = cachePage(none, result('bbbb222', [], [PASS])).split('\n')
    const style = /<style>(body\{.+\})<\/style>/u.exec(lines[1] ?? '')?.[1] ?? ''
    const pair = '<th>base</th><th>candidate</th>'
    expect(lines).toEqual([
      '<!doctype html>',
      `<html lang="en"><head><meta charset="utf-8"><title>cache (short): aaaa111 against bbbb222</title><style>${style}</style></head><body>`,
      '<h1>cache (short): aaaa111 against bbbb222</h1>',
      '<ul><li>Base <code>aaaa111</code>: pass, 1 of 1 gates passed</li><li>Candidate <code>bbbb222</code>: pass, 1 of 1 gates passed</li></ul>',
      '<p>In each pair the base is on the left and the candidate on the right. Hit efficiency is what was read over what was read and lost; the losses and what was written are tokens; the relative cost is every token priced over an input token that is not cached.</p>',
      '<table><thead>',
      '<tr><th rowspan="2">scenario</th><th colspan="3">hit efficiency</th><th colspan="2">lost for a reason given</th><th colspan="2">lost as expired</th><th colspan="2">lost to the upstream</th><th colspan="2">lost for no reason given</th><th colspan="2">written</th><th colspan="3">relative cost</th></tr>',
      `<tr>${pair}<th>points</th>${pair.repeat(5)}${pair}<th>change</th></tr>`,
      '</thead><tbody>',
      '</tbody></table>',
      '<h2>What these readings do not cover</h2>',
      '<ul><li>The upstream is a simulation.</li></ul>',
      '</body></html>',
      '',
    ])
    expect(style.length).toBeGreaterThan(100)
  })

  it('writes a row as its name and its cells, one after another', () => {
    const page = cachePage(BASE, CANDIDATE)
    expect(page).toContain(
      '<tr><th scope="row">extension</th><td>100.0%</td><td>100.0%</td><td>0.0</td><td>0</td>',
    )
  })
})

describe('the command that writes the page', () => {
  const io = () => {
    const lines: string[] = []
    return {
      lines,
      out: (line: string) => void lines.push(line),
      err: (line: string) => void lines.push(`! ${line}`),
    }
  }

  it('reads two result directories and writes one file', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'cache-page-'))
    try {
      writeResult(join(scratch, 'base'), BASE)
      writeResult(join(scratch, 'candidate'), CANDIDATE)
      const told = io()
      const out = join(scratch, 'page.html')
      const code = cachePageCommand(
        [join(scratch, 'base'), join(scratch, 'candidate'), '--out', out],
        told,
      )
      expect([code, told.lines]).toEqual([0, [`Page: ${out}`]])
      expect(readFileSync(out, 'utf8')).toBe(cachePage(BASE, CANDIDATE))
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })

  it('answers 2 and says why on wrong use, on a directory without a result, and on a result of another suite', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'cache-page-'))
    try {
      writeResult(join(scratch, 'base'), BASE)
      writeResult(join(scratch, 'other'), { ...CANDIDATE, suite: 'multi-step' })
      const usage =
        '! usage: perf cache-page <base result directory> <candidate result directory> --out <file>'
      const [base, page] = [join(scratch, 'base'), join(scratch, 'page.html')]
      for (const args of [
        [],
        [base],
        [base, 'x', '--out'],
        [base, base, '--to', page],
        [base, base, '--out', page, 'more'],
      ]) {
        const told = io()
        expect([cachePageCommand(args, told), told.lines]).toEqual([2, [usage]])
      }
      const missing = io()
      const none = join(scratch, 'none')
      const out = ['--out', join(scratch, 'page.html')]
      expect(cachePageCommand([join(scratch, 'base'), none, ...out], missing)).toBe(2)
      expect(missing.lines).toEqual([`! no readable result.json in ${none}`])
      const other = io()
      expect(cachePageCommand([join(scratch, 'base'), join(scratch, 'other'), ...out], other)).toBe(
        2,
      )
      expect(other.lines).toEqual([
        `! ${join(scratch, 'other')} holds a result of multi-step, not of cache`,
      ])
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})
