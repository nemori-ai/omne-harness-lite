import type { Outcome } from '@omne-harness/operation-result'
import type { GenerationProblem } from './generation-rules.ts'
import type { ModelFailure } from './result.ts'
import type { Access, Adoption, GenerationModelRequest } from './root.ts'

/** The parameters are not what the model takes: every way they are not, the first of them as the field and the reason. */
export type GenerationRefusal = Extract<ModelFailure, { kind: 'invalid' }> &
  Readonly<{
    problems: readonly [GenerationProblem, ...GenerationProblem[]]
    /** Parameters that would be taken, the nearest to those given; absent when no guide of the model holds any. */
    example?: Readonly<Record<string, unknown>>
  }>

/** Forms the fixed request of one generation call. The call is then admitted, read and acknowledged as any model call is. */
export interface ModelGenerationPreparation<P> {
  prepare(
    input: Access<P> &
      Readonly<{
        model: string
        /** By name, as the caller gave them; the preparation holds each to the profile. */
        parameters: Readonly<Record<string, unknown>>
        source: Adoption
      }>,
  ): Promise<Outcome<GenerationModelRequest, ModelFailure | GenerationRefusal>>
}
