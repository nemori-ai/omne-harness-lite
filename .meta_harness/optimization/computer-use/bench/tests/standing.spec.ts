import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { Item } from '../src/items.ts'
import { madeIn, standingsOf } from '../src/standing.ts'

const row = (id: string, more: Partial<Item<'public-short'>> = {}): Item<'public-short'> => ({
  id,
  family: id,
  split: 'tuning',
  source: 'made',
  path: `${id}.json`,
  sha256: createHash('sha256').update(id).digest('hex'),
  license: 'open',
  take: true,
  because: '能重置',
  adapt: [],
  ...more,
})
const task = (id: string, goal = 'done') => ({
  id,
  base: 'mac27',
  ask: 'Do it.',
  facts: 'true',
  goal: { it: goal },
  reference: ['true'],
  harms: ['true'],
})
const proved = (id: string, defects: readonly string[] = []) => ({
  id,
  defects,
  proof: {
    start: { it: 'not yet', beside: 'whole' },
    steps: [{ it: 'done', beside: 'whole' }],
    harms: [{ before: { it: 'done', beside: 'whole' }, after: { it: 'done', beside: 'broken' } }],
  },
})

function kept(files: Readonly<Record<string, unknown>>): string {
  const [data, from] = [
    mkdtempSync(join(tmpdir(), 'standing-')),
    mkdtempSync(join(tmpdir(), 'from-')),
  ]
  for (const [name, said] of Object.entries(files))
    writeFileSync(join(from, name), JSON.stringify(said))
  mkdirSync(join(data, 'tasks'))
  execFileSync('tar', ['-czf', join(data, 'tasks', 'tuning.tar.gz'), '-C', from, '.'])
  return data
}

it('tells what became of every public task that is taken', () => {
  const data = kept({
    'a.task.json': task('a'),
    'a.proof.json': proved('a'),
    'b.task.json': { id: 'b', lacks: 'an account' },
    'c.task.json': task('c'),
    // Proved, and written anew since: what it asks for now was never reached.
    'd.task.json': task('d', 'something else'),
    'd.proof.json': proved('d'),
    'e.proof.json': proved('e', ['looking brings something up']),
  })
  const rows = [...'abcdef'].map(id => row(id))
  const told = standingsOf(
    { 'public-short': [...rows, row('g', { take: false })], 'public-long': [row('a')] },
    madeIn(data),
  )
  expect(told.map(({ set, id, stands }) => [set, id, stands])).toEqual([
    ['public-short', 'a', 'sound'],
    ['public-short', 'b', 'cannot be run'],
    ['public-short', 'c', 'not made'],
    ['public-short', 'd', 'not sound'],
    ['public-short', 'e', 'not sound'],
    ['public-short', 'f', 'not made'],
    ['public-long', 'a', 'sound'],
  ])
  expect(told.map(({ why }) => why)).toEqual([
    '',
    'an account',
    'never proved',
    expect.stringContaining('the reference does not pass'),
    'looking brings something up',
    'no task',
    '',
  ])
})
