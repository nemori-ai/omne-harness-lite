import type { Message } from '@omne-harness/message'
import type { Reply } from './result.ts'
import type { Access, Adoption, LiveAsk, LiveModelRequest } from './root.ts'

/** Forms the fixed request of one live call. The call is then admitted as any model call is. */
export interface ModelLivePreparation<P> {
  prepare(
    input: Access<P> &
      Readonly<{
        model: string
        instructions: string
        history?: readonly Message[]
        voice?: string
        /** The voice goes straight between a device and the upstream, by this opaque reference. */
        handshake?: string
        /** Questions asked of what each side says; none is the same as absent. */
        asks?: readonly LiveAsk[]
        source: Adoption
      }>,
  ): Reply<LiveModelRequest>
}
