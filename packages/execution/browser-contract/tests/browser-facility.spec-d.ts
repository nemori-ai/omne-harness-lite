import { expectTypeOf, it } from 'vitest'
import { describeFacility, type FacilityKey } from '@omne-harness/execution-environment-contract'
import { browserFacility, type StepOutcome } from '../src/index.ts'

it('makes browser a facility key with six guarded operations', () => {
  expectTypeOf<'browser'>().toExtend<FacilityKey>()
  expectTypeOf(browserFacility.key).toEqualTypeOf<'browser'>()
})

it('keeps the refusal of a step to its closed set', () => {
  // @ts-expect-error A reason outside the set of step refusals is not a step outcome.
  const outcome: StepOutcome = { kind: 'refused', reason: 'gave-up', candidates: [] }
  void outcome
})

it('makes a declaration of the facility name every operation', () => {
  // @ts-expect-error The declaration leaves out tabs.
  void describeFacility('browser', {
    open: 'guarded',
    find: 'guarded',
    read: 'guarded',
    act: 'guarded',
    shot: 'guarded',
  })
})
