import { REASONING_EFFORTS as dispatched } from '@omne-harness/dispatch-contract'
import { REASONING_EFFORTS, type ReasoningEffort } from '@omne-harness/model-contract'
import { REASONING_EFFORTS as listed } from '@omne-harness/model-protocol'
import type { SavedModelSelection } from '@omne-harness/session-contract'
import { REASONING_EFFORTS as selected } from '@omne-harness/session-protocol'
import { expect, expectTypeOf, it } from 'vitest'

// These members may not depend on Model's contract, so each writes the list out.
it('names the same reasoning efforts, in the same order, wherever they are written out', () => {
  for (const written of [dispatched, listed, selected]) expect(written).toEqual(REASONING_EFFORTS)
  expectTypeOf<
    NonNullable<SavedModelSelection['reasoningEffort']>
  >().toEqualTypeOf<ReasoningEffort>()
})
