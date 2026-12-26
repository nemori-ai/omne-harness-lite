import { stripVTControlCharacters } from 'node:util'
import type { TestRunner } from './tests-run.ts'

export type TestTotals = Readonly<{ passed: number; failed: number }>

type Counts = ReadonlyMap<string, number>
const countsIn = (text: string, count: RegExp): Counts =>
  new Map([...text.matchAll(count)].map(([, number, name = '']) => [name, Number(number)]))

/** One line that says it all; null where it names what is neither a test passed, failed nor left out. */
type LineTotals = Readonly<{
  of: TestRunner
  line: RegExp
  count: RegExp
  others: readonly string[]
}>
const NAMED = /(\d+) ([a-z]+(?: fail)?)/gu
const ONE_LINE: readonly LineTotals[] = [
  // Vitest: `      Tests  1 failed | 2 passed | 1 skipped (4)`
  {
    of: 'vitest',
    line: /^\s*Tests {2}((?:\d+ [a-z ]+? \| )*\d+ [a-z ]+?) \(\d+\)$/u,
    count: NAMED,
    others: ['skipped', 'todo', 'expected fail'],
  },
  // Jest: `Tests:       1 failed, 1 skipped, 2 passed, 4 total`
  {
    of: 'jest',
    line: /^Tests: +((?:\d+ [a-z]+, )*\d+ total)$/u,
    count: NAMED,
    others: ['skipped', 'todo', 'total'],
  },
  // pytest: `===== 1 failed, 2 passed, 1 warning in 0.12s =====`, and the same with -q without the signs
  {
    of: 'pytest',
    line: /^(?=.* (?:passed|failed|errors?)\b)(?:=+ )?((?:\d+ [a-z]+, )*\d+ [a-z]+) in [\d.]+s(?: \([\d:]+\))?(?: =+)?$/u,
    count: NAMED,
    others: ['skipped', 'deselected', 'xfailed', 'xpassed', 'warning', 'warnings', 'rerun'],
  },
  // Cargo: `test result: FAILED. 2 passed; 1 failed; 0 ignored; 0 measured; 3 filtered out; finished in 0.00s`
  {
    of: 'cargo',
    line: /^test result: (?:ok|FAILED)\. ((?:\d+ [a-z ]+; )+)finished in [\d.]+s$/u,
    count: /(\d+) ([a-z]+)/gu,
    others: ['ignored', 'measured', 'filtered'],
  },
]

function totalsOf(counts: Counts, others: readonly string[]): TestTotals | null {
  const known = [...counts].every(
    ([name, count]) =>
      count === 0 || name === 'passed' || name === 'failed' || others.includes(name),
  )
  return known ? { passed: counts.get('passed') ?? 0, failed: counts.get('failed') ?? 0 } : null
}

const NODE_LINE = /^(?:ℹ|#) (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/u
const NODE_NAMES = ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo'] as const

const LONGEST_LINE = 1_000
const LINE_END = /\r?\n/u

/** Reads what a command prints for the totals that the test programs it runs end with. Undefined at first; null once a line of such totals cannot be told. */
export class TestTotalsReader {
  private rest = ''
  private isCut = false
  private totals: TestTotals | null | undefined
  private node: number[] = []
  private readonly runners: ReadonlySet<TestRunner>

  constructor(runners: ReadonlySet<TestRunner>) {
    this.runners = runners
  }

  read(text: string): void {
    const [first = '', ...lines] = text.split(LINE_END)
    this.hold(first)
    for (const next of lines) {
      this.end()
      this.hold(next)
    }
  }

  over(): TestTotals | null | undefined {
    this.end()
    return this.totals
  }

  private hold(part: string): void {
    if (this.rest.length + part.length > LONGEST_LINE) this.isCut = true
    else this.rest += part
  }

  private end(): void {
    const line = this.isCut ? '' : stripVTControlCharacters(this.rest).trimEnd()
    this.rest = ''
    this.isCut = false
    if (this.runners.has('node')) this.nodeLine(line)
    for (const { of, line: shape, count, others } of ONE_LINE) {
      if (!this.runners.has(of)) continue
      const [, counts] = shape.exec(line) ?? []
      if (counts !== undefined) return this.add(totalsOf(countsIn(counts, count), others))
    }
  }

  private nodeLine(line: string): void {
    const [, name, count] = NODE_LINE.exec(line) ?? []
    if (name === undefined || name !== NODE_NAMES[this.node.length]) {
      this.node = name === 'tests' ? [Number(count)] : []
      return
    }
    this.node.push(Number(count))
    if (this.node.length < NODE_NAMES.length) return
    const [, , passed = 0, failed = 0, cancelled = 0] = this.node
    this.node = []
    this.add(cancelled > 0 ? null : { passed, failed })
  }

  private add(totals: TestTotals | null): void {
    if (this.totals === null || totals === null) this.totals = null
    else
      this.totals = {
        passed: (this.totals?.passed ?? 0) + totals.passed,
        failed: (this.totals?.failed ?? 0) + totals.failed,
      }
  }
}

export function testsBrief(
  totals: TestTotals | null | undefined,
  exitCode: number,
): string | undefined {
  if (!totals) return undefined
  const { passed, failed } = totals
  if (exitCode === 0) return failed === 0 && passed > 0 ? `${passed} 条都过` : undefined
  return failed > 0 ? `${passed + failed} 条里 ${failed} 条没过` : undefined
}
