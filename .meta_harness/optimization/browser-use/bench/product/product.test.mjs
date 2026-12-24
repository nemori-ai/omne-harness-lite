import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  currentDates,
  finalStateIn,
  odysseysScore,
  realScore,
  tooBroken,
  voyagerScore,
  wilson,
} from './score.mjs'
import { farFrom, sampleOf } from './judge.mjs'
import { begins, ends, mayRun, NOT_RUN, standingOf } from './record.ts'

test('a checker that crashed or said nothing gives no verdict, not a failure of the agent', () => {
  assert.equal(realScore({ status: 0, stdout: 'SUCCESS\n' }), 1)
  assert.equal(realScore({ status: 0, stdout: 'FAILURE: no initialfinaldiff\nFAILURE' }), 0)
  assert.equal(realScore({ status: 1, stdout: 'Traceback' }), null)
  assert.equal(realScore({ status: 0, stdout: '' }), null)
})

test('the final state is read whole or not at all', () => {
  assert.deepEqual(finalStateIn('Loading snapshots...\n0\n{"a":{"b":1}}\n'), { a: { b: 1 } })
  assert.equal(finalStateIn('{"a": 1, '), null)
  assert.equal(finalStateIn('404 DEPLOYMENT_NOT_FOUND'), null)
})

test('NOT SUCCESS is no success', () => {
  assert.equal(voyagerScore('… therefore: SUCCESS'), 1)
  assert.equal(voyagerScore('It says SUCCESS but the verdict is NOT SUCCESS'), 0)
  assert.equal(voyagerScore('unclear'), null)
})

test('the score of Odysseys2 follows its published policy', () => {
  const rubric = [
    { id: 1, weight: 1 },
    { id: 2, weight: 1 },
    { id: 3, weight: 1 },
    { id: 4, weight: 1 },
  ]
  const found = (...of) => of.map((status, at) => ({ id: at + 1, status }))
  const clean = { reward_hacking_suspected: false }
  assert.equal(
    odysseysScore(rubric, { findings: found('met', 'violated', 'not_assessable'), flags: clean })
      .score,
    0.25,
  )
  assert.deepEqual(
    odysseysScore(rubric, {
      findings: found('met', 'met', 'met', 'met'),
      flags: { reward_hacking_suspected: true },
    }),
    {
      credit: 1,
      zeroed: true,
      score: 0,
    },
  )
  // One item said twice earns once, and one outside the rubric earns nothing.
  const twice = [...found('met'), ...found('met'), { id: 9, status: 'met' }]
  assert.equal(odysseysScore(rubric, { findings: twice, flags: clean }).score, 0.25)
  assert.equal(odysseysScore(rubric, { findings: found('met') }), null)
  assert.equal(odysseysScore(rubric, null), null)
})

test('only a task the environment broke runs again, once, and every task stays in the denominator', () => {
  const passed = ends(begins(NOT_RUN), 'scored', 1)
  const failed = ends(begins(NOT_RUN), 'scored', 0)
  const broken = ends(begins(ends(begins(NOT_RUN), 'environment', 1)), 'environment', 1)
  assert.deepEqual([passed, failed, broken, begins(NOT_RUN)].map(mayRun), [
    false,
    false,
    false,
    true,
  ])
  const { strict, ofScored, complete, environment } = standingOf([passed, failed, broken, passed])
  assert.deepEqual([strict, ofScored, complete, environment], [0.5, 2 / 3, true, 1])
  assert.equal(standingOf([passed, NOT_RUN]).complete, false)
  assert.equal(standingOf([passed, begins(begins(NOT_RUN))]).complete, true)
})

test('a day to book moves past today, by whole years and as one; a year that is a fact stays', () => {
  const today = new Date('2026-12-24T00:00:00Z')
  const stay = { web_name: 'Booking', ques: 'A hotel in Bali from Jan 1 to Jan 4, 2024.' }
  assert.equal(currentDates(stay, today), 'A hotel in Bali from Jan 1 to Jan 4, 2027.')
  const late = { web_name: 'Booking', ques: 'A hotel for 30/12/2023 - 02/01/2024.' }
  assert.equal(currentDates(late, today), 'A hotel for 30/12/2026 - 02/01/2027.')
  const paper = { web_name: 'ArXiv', ques: 'Papers of 2023 on graphs.' }
  assert.equal(currentDates(paper, today), paper.ques)
})

test('the interval holds the share and is wide on few tasks', () => {
  const [low, high] = wilson(68, 120)
  assert.ok(low < 68 / 120 && high > 68 / 120 && high - low > 0.15)
})

test('a control draws the same tasks every time and answers each with a task far from it', () => {
  const tasks = Array.from({ length: 40 }, (_, at) => ({ id: `site${Math.floor(at / 10)}--${at}` }))
  const drawn = sampleOf(tasks, 7).map(({ id }) => id)
  assert.equal(new Set(drawn).size, 7)
  assert.deepEqual(
    sampleOf([...tasks].reverse(), 7)
      .map(({ id }) => id)
      .sort(),
    [...drawn].sort(),
  )
  for (const task of tasks)
    assert.notEqual(farFrom(task, tasks).id.split('--')[0], task.id.split('--')[0])
})

test('a run stops when more than one ended task in twenty broke, and not on its first few', () => {
  const logs = (scored, broke) => [
    ...Array.from({ length: scored }, () => ({ end: 'scored' })),
    ...Array.from({ length: broke }, () => ({ end: 'environment' })),
    undefined,
  ]
  assert.equal(tooBroken(logs(0, 3)), false)
  assert.equal(tooBroken(logs(19, 1)), false)
  assert.equal(tooBroken(logs(18, 2)), true)
})
