// The submission protocol of form secrets, judged by the model in docs/architecture/verification/form-secret:
// every run maps what the cards and the custody hold back to the model's state and checks its properties.
import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  byCardAndField,
  byWholeKey,
  useForms,
  type Attempt,
  type CommitFault,
  type Op,
  type Place,
  type PutFault,
} from './form-scene.ts'

type Step =
  | Readonly<{ kind: 'submit'; attempt: Attempt }>
  | Readonly<{ kind: 'take'; op: Op }>
  | Readonly<{ kind: 'sweep' | 'end' }>
  | Readonly<{ kind: 'standing'; answers: boolean }>

const scene = useForms()
// What the runs reached: a property that holds says little unless these happened.
const reached = { decided: 0, taken: 0, refused: 0, unknown: 0, swept: 0 }

const putFault = fc.constantFrom<PutFault>(
  'none',
  'none',
  'none',
  'lost-after-writing',
  'lost',
  'refused',
)
const attemptOf = (op: Op): fc.Arbitrary<Attempt> =>
  fc.record({
    op: fc.constant(op),
    puts: fc.array(putFault, { maxLength: 2 }),
    commit: fc.constantFrom<CommitFault>('none', 'none', 'none', 'down-before', 'down-after'),
  })
const op = fc.constantFrom<Op>('a', 'b')
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: op.chain(attemptOf).map((attempt): Step => ({ kind: 'submit', attempt })),
  },
  { weight: 3, arbitrary: op.map((taker): Step => ({ kind: 'take', op: taker })) },
  { weight: 2, arbitrary: fc.constant<Step>({ kind: 'sweep' }) },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: 'end' }) },
  { weight: 1, arbitrary: fc.boolean().map((answers): Step => ({ kind: 'standing', answers })) },
)
const plan = fc.record({
  race: fc.tuple(attemptOf('a'), attemptOf('b')),
  later: fc.array(step, { maxLength: 6 }),
})

/** Two people submit at once, then anything follows; at the end the work is over and one sweep has run. */
const modelHolds = (place: Place) =>
  fc.asyncProperty(fc.scheduler(), plan, async (scheduler, drawn) => {
    const s = await scene(place, f => scheduler.scheduleFunction(f))
    const run = <T>(work: Promise<T>) => scheduler.waitFor(work)
    const submit = async (attempt: Attempt) => {
      if ((await s.submit(attempt)).kind === 'unknown') reached.unknown += 1
    }
    const check = async () => {
      if ((await s.check()) !== undefined) reached.decided += 1
    }
    await run(Promise.all(drawn.race.map(submit)))
    await check()
    for (const each of drawn.later) {
      switch (each.kind) {
        case 'submit':
          await run(submit(each.attempt))
          break
        case 'take': {
          const answer = await run(s.take(each.op))
          if (answer.kind === 'secret') reached.taken += 1
          if (answer.kind === 'refused') reached.refused += 1
          break
        }
        case 'sweep': {
          const swept = await run(s.sweep())
          if (swept.kind === 'swept' && swept.removed > 0) reached.swept += 1
          break
        }
        case 'end':
          await s.end()
          break
        case 'standing':
          s.standing(each.answers)
      }
      await check()
    }
    s.standing(true)
    await s.end()
    expect(await run(s.sweep())).toMatchObject({ kind: 'swept', kept: 0 })
    expect(s.heldKeys(), 'Cleaned').toEqual([])
  })

it('keeps the properties of the model when two people submit at once, writes are lost and the server falls', async () => {
  await fc.assert(modelHolds(byWholeKey), { numRuns: 60 })
  for (const [what, times] of Object.entries(reached)) expect(times, what).toBeGreaterThan(0)
}, 120_000)

it('breaks them when the custody key drops the identity of the submission', async () => {
  const out = await fc.check(modelHolds(byCardAndField), { numRuns: 60, seed: 20261214 })
  expect(out.failed).toBe(true)
  expect(String(out.errorInstance)).toMatch(/DecidedHasValue|UsedIsChosen/)
}, 120_000)
