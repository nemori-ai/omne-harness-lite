import { DECISION_REPRESENTATION } from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'
import { preparesOnce, type AskedOnceOptions } from './asked-once.ts'

export type DecisionPreparationOptions<P> = AskedOnceOptions<P>

/** Forms a decision request on the `decisions` profile its model resolves to. */
export function createDecisionPreparation<P>(
  options: DecisionPreparationOptions<P>,
): ModelDecisionPreparation<P> {
  return {
    prepare: preparesOnce(options, {
      kind: 'decisions',
      representation: DECISION_REPRESENTATION,
      otherKind: 'not-a-decision-model',
      fit: (_profile, ask) => ({ ask, problems: [] }),
    }),
  }
}
