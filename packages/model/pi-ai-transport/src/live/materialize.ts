import type {
  MaterializationReceipt,
  Supplier,
  TransportFailure,
} from '@omne-harness/model-contract'
import type {
  LiveDevice,
  LiveSession,
  MaterializedLiveTransport,
  MaterializeFailure,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import { routeFor, type CheckedConfig, type CheckedRoute } from '../config.ts'
import { canonicalDigest } from '../canonical-json.ts'
import type { PiLiveSend } from '../send.ts'
import { createLiveDecider } from './decide.ts'
import { fetchCreate, openDirectSession } from './direct.ts'
import { openLiveSession, type LiveSocket, type LiveSocketFactory } from './session.ts'

// Node's own WebSocket takes the headers in its second argument; the DOM typing it carries does not say so.
type NodeSocketConstructor = new (
  url: URL,
  init: Readonly<{ headers: Readonly<Record<string, string>> }>,
) => LiveSocket
const nodeSocket: LiveSocketFactory = (url, headers) =>
  new (WebSocket as unknown as NodeSocketConstructor)(url, { headers })

const gone = (): LiveSession => ({
  facts: {
    [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }),
  },
  input: { send: () => 'closed', media: () => 'dropped', close: () => {} },
})

/** The headers a live session connects with: the auth of the route's credential; undefined while it cannot be read. */
function headersOf(
  config: CheckedConfig,
  route: CheckedRoute,
): Readonly<Record<string, string>> | undefined {
  const secrets = config.credential.read()
  if (secrets === undefined) return undefined
  if (route.auth === null) return {}
  const secret = secrets.get(route.auth.item)
  if (secret === undefined) return undefined
  const scheme = route.auth.kind === 'key' ? 'Key' : 'Bearer'
  return { authorization: `${scheme} ${secret}` }
}

// One connection seat per live session, consumed by its one open in the send boundary's synchronous window where
// the credential is readable; the seat is freed when its session is gone, or at close if it never opened.
export async function materializeLive(
  input: Readonly<{
    config: CheckedConfig
    route: CheckedRoute
    supplier: Supplier
    send: PiLiveSend
    device: LiveDevice | undefined
    signal: AbortSignal
  }>,
): Promise<Outcome<MaterializedLiveTransport, MaterializeFailure>> {
  const { config, route, supplier, send, device, signal } = input
  const direct = send.via === 'direct'
  if (direct !== (device !== undefined))
    return { failure: { kind: 'invalid', field: 'request.media', reason: 'device' } }
  const body =
    device === undefined ? send.start : { session: send.start, transport: peer(device.offer) }
  const reservation = await config.network.capacity.reserve(signal)
  if (reservation === undefined) return { failure: unavailable(signal.aborted) }
  const receipt: MaterializationReceipt = Object.freeze({
    supplier: supplier.adoption,
    representation: send.representation,
    payloadDigest: canonicalDigest(body),
  })
  return {
    ok: {
      receipt,
      open(openSignal) {
        const seat = reservation.consume()
        const headers = 'ok' in seat ? headersOf(config, route) : undefined
        if (!('ok' in seat) || headers === undefined) {
          if ('ok' in seat) seat.ok.release()
          device?.notOpened('unreachable')
          return gone()
        }
        const socket = config.liveSocket ?? nodeSocket
        const asks = send.asks ?? []
        const provider =
          send.decisions === undefined ? undefined : config.routes.get(supplier.provider)
        const decisionsRoute =
          provider === undefined || send.decisions === undefined
            ? undefined
            : routeFor(provider, send.decisions.endpoint)
        const decide =
          decisionsRoute === undefined || send.decisions === undefined
            ? undefined
            : createLiveDecider({
                config,
                route: decisionsRoute,
                headers: headersOf(config, decisionsRoute),
                decisions: send.decisions,
              })
        const common = {
          url: route.url,
          headers,
          accounting: route.accounting,
          asks,
          ...(decide === undefined ? {} : { decide }),
          socket,
        }
        const ended = () => seat.ok.release()
        if (device === undefined)
          return openLiveSession({ ...common, start: body, signal: openSignal, ended })
        const create = config.liveCreate ?? fetchCreate
        return openDirectSession({ ...common, body, device, create, signal: openSignal, ended })
      },
      async close() {
        reservation.release()
      },
    },
  }
}

const peer = (sdp: string) => ({ type: 'webrtc', sdp })

function unavailable(cancelled: boolean): TransportFailure {
  const diagnostic = cancelled ? 'cancelled' : 'network-closed'
  return { kind: 'unavailable', dependency: 'connection-capacity', diagnostic }
}
