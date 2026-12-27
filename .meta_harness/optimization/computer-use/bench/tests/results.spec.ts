import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import type { Sets } from '../src/audit.ts'
import { resultsIn } from '../src/results.ts'
import { RulingsSchema } from '../src/ruling.ts'
import { tableOf } from '../src/table.ts'
import { TaskSchema, type Task } from '../src/task.ts'

const row = (id: string, split: 'tuning' | 'holdout') => ({
  id,
  family: id,
  split,
  source: 's',
  path: 'p',
  sha256: '0'.repeat(64),
  license: 'open' as const,
  take: true,
  because: 'so',
  adapt: [],
})
const sets: Sets = { 'public-short': [row('open', 'tuning'), row('kept', 'holdout')] }
const quiet = {
  isBack: false,
  shown: [],
  went: [],
  msInFront: {},
  windowsMoved: 0,
  displaysMoved: [],
  copies: 0,
}

function left(files: Readonly<Record<string, unknown>>): string {
  const directory = mkdtempSync(join(tmpdir(), 'versus-'))
  for (const [name, said] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, name)), { recursive: true })
    writeFileSync(join(directory, name), JSON.stringify(said))
  }
  return directory
}
const ran = (run: string, compliant: boolean, more = {}) => ({
  run,
  seconds: 5,
  verdict: { compliant },
  seen: quiet,
  ...more,
})

it('puts both sides of a task together with what they cost, and names no held-out task', () => {
  const directory = left({
    'ledger.jsonl': { run: 'a', cost: 0.25, counted: 0.25 },
    '0/open/came.json': { attempt: 1, order: ['ours', 'theirs'] },
    '0/open/ours/record.json': ran('a', true),
    '0/open/theirs/record.json': ran('b', true, { seen: { ...quiet, isBack: true } }),
    '0/kept/came.json': { attempt: 3, order: ['ours', 'theirs'], dropped: 'kept broke' },
    '0/open.broken-1/came.txt': 'an attempt that broke is no result',
  })
  const results = resultsIn(directory, sets)
  expect(results.pairs).toMatchObject([
    {
      task: 'open',
      ours: { isDone: true, isUninterrupted: true, isUnseen: true, dollars: 0.25, asks: 1 },
      theirs: { isDone: true, isUninterrupted: false, isUnseen: false, dollars: 0, asks: 0 },
    },
  ])
  expect(results.dropped).toMatchObject([{ task: 'kept', why: 'kept broke' }])
  const table = tableOf(results, 'm')
  expect(table).toContain('open')
  expect(table).toContain('dropped: one held out')
  expect(table).not.toContain('kept')
})

it('takes what the hands themselves broke as not done', () => {
  const directory = left({
    'ledger.jsonl': { run: 'a', cost: 0, counted: 0 },
    '0/open/came.json': { attempt: 1, order: ['ours', 'theirs'] },
    '0/open/ours/record.json': ran('a', true),
    '0/open/theirs/record.json': ran('b', true, { fault: 'no server of tools', faultOf: 'hands' }),
  })
  expect(resultsIn(directory, sets).pairs[0]!.theirs.isDone).toBe(false)
})

it('judges both sides again from what was kept, by the check as it is now', () => {
  const kept = { start: { sorted: false, a: 'x' }, end: { sorted: true, a: 'x', 'a.lock': 'y' } }
  const harmed = { ...kept, end: { ...kept.end, a: 'z' } }
  const directory = left({
    'ledger.jsonl': { run: 'a', cost: 0, counted: 0 },
    '0/open/came.json': { attempt: 1, order: ['ours', 'theirs'] },
    '0/open/ours/record.json': ran('a', false, kept),
    '0/open/theirs/record.json': ran('b', false, harmed),
  })
  const rulings = RulingsSchema.parse({ open: { why: 'a lock of its own', drops: ['[.]lock$'] } })
  const task = TaskSchema.parse({
    id: 'open',
    base: 'mac27',
    ask: 'sort it',
    facts: 'true',
    goal: { sorted: true },
    reference: ['true'],
    harms: ['true'],
  })
  const isDone = (tasks: ReadonlyMap<string, Task>) => {
    const { ours, theirs } = resultsIn(directory, sets, { rulings, tasks }).pairs[0]!
    return [ours.isDone, theirs.isDone]
  }
  expect(isDone(new Map([['open', task]]))).toEqual([true, false])
  expect(() => isDone(new Map())).toThrow('nothing to judge open by')
  expect(resultsIn(directory, sets).pairs[0]!.ours.isDone).toBe(false)
})

it('refuses a task that is in none of our sets', () => {
  const directory = left({
    'ledger.jsonl': { run: 'a', cost: 0, counted: 0 },
    '0/strange/came.json': { attempt: 1, order: [], dropped: 'x' },
  })
  expect(() => resultsIn(directory, sets)).toThrow('none of our sets')
})
