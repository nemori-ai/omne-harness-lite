import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  asksOnceMerged,
  brokenBy,
  claimsBothOnceMerged,
  DRAFT_ACTS,
  forgetsWhatWasTakenOut,
  givesUpInSilence,
  mergeByLines,
  settlingFor,
  tellsNoMoreOnceSaved,
  tellsOnAfterAPress,
  type DraftAct,
  type Tally,
  type WorldRules,
} from '../src/testing/index.ts'

const RULES: WorldRules = { merge: mergeByLines, isConditional: true }
const act = fc.oneof(
  ...DRAFT_ACTS.map(({ name, weight }) => ({
    weight,
    arbitrary: fc.record<DraftAct>({
      name: fc.constant(name),
      at: fc.nat(11),
      how: fc.nat(5),
      more: fc.nat(2),
    }),
  })),
)
const acts = fc.array(act, { maxLength: 120, size: 'max' })

it('keeps what the person typed, lets nothing unseen vanish, asks only where both changed, has one save at a time, and says of a save only what is so', async () => {
  const tally: Tally = {}
  await fc.assert(
    fc.asyncProperty(acts, async each => {
      expect(await brokenBy(each, RULES, tally)).toEqual([])
    }),
    { numRuns: 2000 },
  )
  for (const name of [
    'clean',
    'drafted',
    'overlapping',
    'sending',
    'reading-aside',
    'merging',
    'waiting',
    'asking',
    'composing',
    'not-there',
    'not-caught-up',
    'comparing',
    'saved',
    'set-aside',
    'keeps-changing',
    'has others',
    'both',
    'lost',
    'back',
  ])
    expect(tally[name] ?? 0, name).toBeGreaterThan(20)
})

it('never asks the person when they and the others write in different places', async () => {
  await fc.assert(
    fc.asyncProperty(acts, async each => {
      expect(await brokenBy(each, { ...RULES, isApart: true })).toEqual([])
    }),
    { numRuns: 1000 },
  )
})

it.each<[string, WorldRules, RegExp]>([
  [
    'an engine that settles an overlap for the draft',
    { ...RULES, merge: settlingFor('draft') },
    /nobody saw/u,
  ],
  [
    'an engine that settles an overlap for the file',
    { ...RULES, merge: settlingFor('now') },
    /lost what was typed/u,
  ],
  [
    'a source that writes over whatever is there',
    { ...RULES, isConditional: false },
    /nobody saw/u,
  ],
  [
    'a draft that takes silence for a failed save',
    { ...RULES, step: givesUpInSilence },
    /behind the back/u,
  ],
  [
    'a draft that asks where the two sides went together',
    { ...RULES, isApart: true, step: asksOnceMerged },
    /both kept apart/u,
  ],
  [
    'a draft that says both are there because something came in',
    { ...RULES, step: claimsBothOnceMerged },
    /something of the others is not/u,
  ],
  [
    'a draft that forgets which lines a save took out',
    { ...RULES, step: forgetsWhatWasTakenOut },
    /it is not there/u,
  ],
  [
    'a draft that goes on telling of an earlier save',
    { ...RULES, step: tellsOnAfterAPress },
    /still tells|tells of/u,
  ],
  [
    'a draft that takes back what it told once a save went through',
    { ...RULES, step: tellsNoMoreOnceSaved },
    /does not tell any more|tells of/u,
  ],
])('finds out %s', async (_what, rules, said) => {
  const found = await fc.check(
    fc.asyncProperty(acts, async each => {
      const all = await brokenBy(each, rules)
      if (all.some(one => said.test(one))) throw new Error(all.join())
    }),
    { numRuns: 10_000 },
  )
  expect(found.failed).toBe(true)
})
