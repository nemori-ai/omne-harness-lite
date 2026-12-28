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
import type { CheckedConfig, CheckedRoute } from '../config.ts'
import { canonicalDigest } from '../canonical-json.ts'
import type { PiLiveSend } from '../send.ts'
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

/** The headers a live session connects with: the bearer of the route's credential; undefined while it cannot be read. */
function headersOf(config: CheckedConfig, route: CheckedRoute) {
  const secrets = config.credential.read()
  if (secrets === undefined) return undefined
  if (route.auth === null) return {}
  const secret = secrets.get(route.auth.item)
  return secret === undefined ? undefined : { authorization: `Bearer ${secret}` }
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
  const bodies = bodiesOf(send, device)
  const reservation = await config.network.capacity.reserve(signal)
  if (reservation === undefined) return { failure: unavailable(signal.aborted) }
  const receipt: MaterializationReceipt = Object.freeze({
    supplier: supplier.adoption,
    representation: send.representation,
    payloadDigest: canonicalDigest(bodies[0]),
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
        const { append } = send
        const common = {
          url: route.url,
          headers,
          accounting: route.accounting,
          asks,
          append,
          socket,
        }
        const ended = () => seat.ok.release()
        if (device === undefined)
          return openLiveSession({ ...common, start: bodies[0], signal: openSignal, ended })
        const create = config.liveCreate ?? fetchCreate
        return openDirectSession({ ...common, bodies, device, create, signal: openSignal, ended })
      },
      async close() {
        reservation.release()
      },
    },
  }
}

type Body = Readonly<Record<string, unknown>>

/** What the session is asked with, and then with each shorter history the request allows. */
function bodiesOf(send: PiLiveSend, device: LiveDevice | undefined): readonly [Body, ...Body[]] {
  if (device === undefined) return [send.start]
  const transport = { type: 'webrtc', sdp: device.offer }
  const { input, ...rest } = send.start
  const items: readonly unknown[] = Array.isArray(input) ? input : []
  const shorter = (send.shorterHistories ?? []).map(kept => ({
    session: kept === 0 ? rest : { ...send.start, input: items.slice(0, kept) },
    transport,
  }))
  return [{ session: send.start, transport }, ...shorter]
}

function unavailable(cancelled: boolean): TransportFailure {
  const diagnostic = cancelled ? 'cancelled' : 'network-closed'
  return { kind: 'unavailable', dependency: 'connection-capacity', diagnostic }
}
