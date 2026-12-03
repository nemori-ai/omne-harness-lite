import type { Reply } from './result.ts'
import type { Access, Adoption, GenerationModelRequest } from './root.ts'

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
  ): Reply<GenerationModelRequest>
}
