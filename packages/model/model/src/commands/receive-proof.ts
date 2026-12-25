import { mergeReceiveWindow } from './state.ts'
import type { CallDocument, DispatchDocument, ModelCommandsEvidence } from './types.ts'

type Answer = ReturnType<ModelCommandsEvidence['receive']>
export type ReceiveProof = Readonly<{ proven: boolean; sinceStart: boolean }>

export const NOT_SENT_PROOF: ReceiveProof = { proven: true, sinceStart: false }

export function receiveProofOf(answer: Answer, window: string, batchDigest: string): ReceiveProof {
  const proven =
    'ok' in answer &&
    answer.ok.window === window &&
    answer.ok.batchDigest === batchDigest &&
    answer.ok.paused === true &&
    answer.ok.noPrefetch === true
  return { proven, sinceStart: proven && answer.ok.sinceStart === true }
}

/** A proof since the start also closes the windows that ended without a proof of their own. */
export function closeReceiveWindow(
  call: CallDocument,
  dispatch: DispatchDocument,
  window: string,
  proof: ReceiveProof,
): void {
  if (proof.sinceStart)
    for (const [earlier, state] of dispatch.windows)
      if (state === 'unproven') dispatch.windows.set(earlier, 'closed')
  mergeReceiveWindow(call, dispatch, window, proof.proven)
}
