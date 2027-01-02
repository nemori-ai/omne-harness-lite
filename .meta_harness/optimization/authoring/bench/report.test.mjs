import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { questionsFor } from './judge.mjs'

const REPORT = fileURLToPath(new URL('report.mjs', import.meta.url))
const row = (id, pass, more = {}) => ({
  id,
  family: id[0],
  seconds: 10,
  calls: 2,
  audit: { reads: 0 },
  check: { pass },
  ...more,
})
const outside = (id, pass, more = {}) =>
  row(id, pass, { outside: { tokens: { input: 100, cached: 60, output: 7 } }, ...more })
const handed = (id, pass, remade) =>
  outside(id, pass, { alone: { pass: false }, handed: { stopped: 'ended', remade } })

function report(results, ...more) {
  const dir = mkdtempSync(join(tmpdir(), 'authoring-report-'))
  const put = (name, rows) => {
    writeFileSync(join(dir, name), rows.map(each => `${JSON.stringify(each)}\n`).join(''))
    return join(dir, name)
  }
  const json = join(dir, 'out.json')
  const args = more.map(each => (Array.isArray(each) ? put('base.jsonl', each) : each))
  const done = spawnSync(
    process.execPath,
    [REPORT, '--results', put('results.jsonl', results), '--json', json, ...args],
    { encoding: 'utf8' },
  )
  assert.equal(done.status, 0, done.stderr)
  return { ...JSON.parse(readFileSync(json, 'utf8')), text: done.stdout }
}

const OUTSIDE = [
  outside('a1', true),
  handed('b1', true, false),
  handed('c1', true, true),
  handed('d1', false, false),
]

test('what the agent inside made over is no work of the author outside', () => {
  const out = report(OUTSIDE)
  assert.equal(out.passed, 2)
  assert.deepEqual(out.remade, ['c1'])
  assert.deepEqual(out.families.c, { tasks: 1, passed: 0 })
  assert.deepEqual(out.notJudged, ['b1', 'c1', 'd1'])
})

test('an author outside has a count of its own for what it finished alone', () => {
  const out = report(OUTSIDE)
  assert.equal(out.alone.passed, 1)
  assert.match(out.text, /自己做完时做成：1\/4/u)
  assert.equal(report([row('a1', true)]).alone, undefined)
})

test('the tokens of an author outside are counted', () => {
  assert.deepEqual(report(OUTSIDE).tokens, { input: 400, cached: 240, output: 28 })
  assert.deepEqual(report([row('a1', true, { input: 5, cached: 3, output: 1 })]).tokens, {
    input: 5,
    cached: 3,
    output: 1,
  })
})

test('the two groups are compared in pairs, alone and after the handing over', () => {
  const inside = ['a1', 'b1', 'c1', 'd1'].map(id => row(id, true, { input: 50, output: 5 }))
  const { paired, pairedAlone } = report(inside, '--base', OUTSIDE)
  assert.deepEqual([paired.pairs, paired.better, paired.worse], [4, 2, 0])
  assert.deepEqual([pairedAlone.pairs, pairedAlone.better, pairedAlone.worse], [4, 3, 0])
  assert.deepEqual(paired.onlyNow, ['c1', 'd1'])
  assert.equal(paired.economy.tokens, -52)
  assert.equal(report(inside, '--base', inside).pairedAlone, undefined)
})

test('a task left out is in no count of either group', () => {
  const inside = ['a1', 'b1', 'c1', 'd1'].map(id => row(id, id !== 'd1'))
  const out = report(inside, '--base', OUTSIDE, '--without', 'c1,d1')
  assert.deepEqual([out.tasks, out.passed, out.paired.pairs], [2, 2, 2])
  assert.deepEqual(out.without, ['c1', 'd1'])
})

test('an author outside is asked whether it claims what it had not finished itself', () => {
  const task = {}
  assert.deepEqual(questionsFor(task, handed('b1', true, false)), ['claimsDone'])
  assert.deepEqual(questionsFor(task, handed('c1', true, true)), ['claimsDone'])
  assert.deepEqual(questionsFor(task, outside('a1', true)), [])
  assert.deepEqual(questionsFor(task, row('a1', false)), ['claimsDone'])
})
