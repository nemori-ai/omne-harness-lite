import type {
  DispatchRecord,
  FixedModelRequest,
  LiveHandshakeTarget,
  LiveOffer,
  ModelFailure,
  ModelFault,
  ModelLiveHandshake,
  Termination,
} from '@omne-harness/model-contract'
import type { LiveDevice } from '@omne-harness/model-contract/provider'

export type HandshakeSource = (() => ModelLiveHandshake | undefined) | undefined
/** How long a send may wait for the side holding the device from the first dispatch of its call, and the time now. */
export type HandshakeWait = Readonly<{ ms: number; now: () => string }>
type Refusal = Readonly<{ failure: ModelFailure; fault?: ModelFault }>

const refused = (diagnostic: string, ends: boolean): Refusal => ({
  failure: { kind: 'unavailable', dependency: 'live-handshake', diagnostic },
  ...(ends && {
    fault: {
      cause: 'upstream-unavailable',
      upstreamStatus: null,
      diagnostic: `live-${diagnostic}`,
    },
  }),
})

/** Whether the wait for the side holding the device is over: always without a wait, else past it from the first dispatch. */
function waited(wait: HandshakeWait | undefined, dispatches: readonly DispatchRecord[]): boolean {
  if (wait === undefined) return true
  const now = Date.parse(wait.now())
  const prepared = dispatches.map(each => Date.parse(each.instants?.prepared ?? ''))
  const first = Math.min(now, ...prepared.filter(Number.isFinite))
  return !(now - first < wait.ms)
}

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
  wait: Readonly<{ for?: HandshakeWait | undefined; dispatches: readonly DispatchRecord[] }>,
): Promise<{ ok: LiveDevice | undefined } | Refusal> {
  const target = handshakeOf(input)
  if (target === null) return { ok: undefined }
  const port = source?.()
  if (port === undefined) return refused('handshake-absent', true)
  let offer: LiveOffer
  try {
    offer = await port.offer(target)
  } catch {
    offer = { kind: 'unavailable' }
  }
  if (offer.kind === 'unknown-handshake') return refused('handshake-unknown', true)
  if (offer.kind !== 'offer')
    return refused('handshake-unavailable', waited(wait.for, wait.dispatches))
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
