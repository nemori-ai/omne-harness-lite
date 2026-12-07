import type {
  FixedModelRequest,
  LiveHandshakeTarget,
  LiveOffer,
  ModelFailure,
  ModelLiveHandshake,
  Termination,
} from '@omne-harness/model-contract'
import type { LiveDevice } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'

export type HandshakeSource = (() => ModelLiveHandshake | undefined) | undefined

const refused = (diagnostic: string): Readonly<{ failure: ModelFailure }> => ({
  failure: { kind: 'unavailable', dependency: 'live-handshake', diagnostic },
})

/** The handshake of a call whose voice goes straight from a device; null for every other call. */
export function handshakeOf(
  input: Readonly<Pick<LiveHandshakeTarget, 'tenant' | 'call'> & { request: FixedModelRequest }>,
): LiveHandshakeTarget | null {
  const { request, tenant, call } = input
  if (request.kind !== 'live' || request.media.via !== 'direct') return null
  return { tenant, call, handshake: request.media.handshake }
}

async function quietly(said: () => Promise<unknown>): Promise<void> {
  try {
    await said()
  } catch {
    // The side holding the device being away does not hold the call.
  }
}

/** Takes the offer of a direct call before anything is sent; without it the call is refused, surely unsent. */
export async function offerOf(
  input: Parameters<typeof handshakeOf>[0],
  source: HandshakeSource,
): Promise<Outcome<LiveDevice | undefined, ModelFailure>> {
  const target = handshakeOf(input)
  if (target === null) return { ok: undefined }
  const port = source?.()
  if (port === undefined) return refused('handshake-absent')
  let offer: LiveOffer
  try {
    offer = await port.offer(target)
  } catch {
    offer = { kind: 'unavailable' }
  }
  if (offer.kind === 'unknown-handshake') return refused('handshake-unknown')
  if (offer.kind !== 'offer') return refused('handshake-unavailable')
  return {
    ok: {
      offer: offer.sdp,
      async answer(sdp) {
        const now = source?.()
        if (now === undefined) return false
        try {
          return (await now.answer({ ...target, sdp })) === 'given'
        } catch {
          return false
        }
      },
      notOpened(reason) {
        void quietly(async () => source?.()?.notOpened({ ...target, reason }))
      },
    },
  }
}

/** Tells the side holding the device once how its call ended. */
export function reportEnded(
  source: HandshakeSource,
  target: LiveHandshakeTarget,
  end: Termination['kind'],
): Promise<void> {
  return quietly(async () => source?.()?.ended({ ...target, end }))
}
