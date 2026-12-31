import type {
  ConnectRetryReason,
  MaterializationReceipt,
  OwnChange,
  Supplier,
  TransportFailure,
  WireRecord,
} from '@omne-harness/model-contract'
import type {
  MaterializeFailure,
  MaterializedTransport,
  OmittedMedium,
  ProviderDiagnostic,
  TransportDispatch,
  SentFact,
} from '@omne-harness/model-contract/provider'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import type { Outcome } from '@omne-harness/operation-result'
import type { ConnectionReservation } from './capacity.ts'
import type { CheckedConfig, CheckedRoute } from './config.ts'
import { startExchange, type ExchangeRefusal, type HttpExchange } from './http.ts'
import { endedBeforeSend, factsOfSend, noFacts } from './fact-stream.ts'
import { retryBeforeRequestSent } from './retry.ts'
import { bodyDigest, serializeBody } from './payload.ts'
import { putBatchFile } from './batch/files.ts'
import type { PiRequestSend } from './send.ts'
import { uploadAll } from './upload.ts'
import type { CarriedState, PiMaterializedMedia } from './family.ts'
import type { FitPlace } from './media.ts'
import {
  continuedMarks,
  relate,
  wireBlocks,
  withCarried,
  type ContinuedMarks,
} from './wire-prefix.ts'
import {
  IMAGE_PART_OVERHEAD_BYTES,
  base64Bytes,
  cutOf,
  imageBudget,
  imageRoom,
  imagesOverCount,
  sharedLine,
  type ImageLimit,
  omittedTextOf,
  referenceKey,
} from './media-fit.ts'
import type { SendEnd } from './termination.ts'

export type MaterializedHandle = MaterializedTransport

export type MaterializeInput = Readonly<{
  config: CheckedConfig
  route: CheckedRoute & Readonly<{ framing: 'events' | 'whole' | 'job' | 'media' }>
  supplier: Supplier
  unaccepted: TransportDispatch['unaccepted']
  continued?: TransportDispatch['continued']
  keepAlive?: TransportDispatch['keepAlive']
  requestBytes?: number
  send: PiRequestSend
  signal: AbortSignal
}>

/** The fingerprint is derived: when it cannot be computed the request goes out as it is, without one. */
function wireOf(
  input: MaterializeInput,
  fitted: Fitted,
  continued: ContinuedMarks | undefined,
): WireRecord | undefined {
  const { body, systemMessages } = fitted.encoded
  if (systemMessages === undefined) return undefined
  try {
    const blocks = wireBlocks(body, systemMessages)
    if (blocks === null) return undefined
    const before = new Set(
      input.continued?.kind === 'known' ? (input.continued.unaccepted ?? []) : input.unaccepted,
    )
    const dropped = input.unaccepted.some(message => !before.has(message))
    const own: readonly OwnChange[] = [
      ...(fitted.omitted.length > 0 ? (['media-omitted'] as const) : []),
      ...(dropped ? (['replay-dropped'] as const) : []),
    ]
    return {
      prefix: withCarried(blocks.summary, continued?.live ?? [], blocks),
      relation: relate(input.continued, blocks),
      ...(input.send.opening === true ? { opening: blocks.opening } : {}),
      ...(input.send.kept === undefined ? {} : { kept: input.send.kept }),
      ...(input.send.effort === undefined ? {} : { effort: input.send.effort }),
      ...(own.length === 0 ? {} : { own }),
    }
  } catch {
    return undefined
  }
}

type MaterializedPhase =
  | Readonly<{
      kind: 'held'
      reservation: ConnectionReservation
      body: Uint8Array
      transmitted: Transmitted | null
    }>
  | Readonly<{
      kind: 'uploading'
      reservation: ConnectionReservation
      stop: AbortController
      done: Promise<void>
    }>
  | Readonly<{ kind: 'started'; exchange: HttpExchange | null }>
  | Readonly<{ kind: 'closed'; done: Promise<void> }>

function least(...limits: readonly (number | undefined)[]): number | undefined {
  const given = limits.filter(limit => limit !== undefined)
  return given.length === 0 ? undefined : Math.min(...given)
}

export async function materialize(
  input: MaterializeInput,
): Promise<Outcome<MaterializedHandle, MaterializeFailure>> {
  const { config, supplier, unaccepted, send, signal } = input
  const reservation = await config.network.capacity.reserve(signal)
  if (reservation === undefined)
    return { failure: capacityUnavailable(signal.aborted ? 'cancelled' : 'network-closed') }
  let handedOver = false
  try {
    if (signal.aborted) return { failure: capacityUnavailable('cancelled') }
    const others = await send.media(config.media, signal)
    if (!('ok' in others)) return others
    const limit = least(send.requestBytes, config.limits.maxRequestBytes, input.requestBytes)
    const continued = continuedMarks(input.continued, config.now())
    const fitted = await fitPlaces({
      send,
      read: config.media,
      others: others.ok,
      unaccepted,
      continued,
      keepAlive: input.keepAlive,
      signal,
      limits: { request: limit, carried: config.limits.carriedMediaBytes },
    })
    if ('failure' in fitted) return fitted
    const { encoded, body, omitted } = fitted.ok
    const sentMedia = fitted.ok.media
    if (limit !== undefined && body.byteLength > limit)
      return {
        failure: {
          kind: 'over-limit',
          metric: 'request-bytes',
          limit: String(limit),
          actual: String(body.byteLength),
        },
      }
    const diagnostics = Object.freeze([...encoded.diagnostics])
    const { replayFormat } = send
    const wire = wireOf(input, fitted.ok, continued)
    const receipt: MaterializationReceipt = Object.freeze({
      supplier: supplier.adoption,
      representation: send.representation,
      payloadDigest: bodyDigest(encoded.body, body),
      ...(sentMedia.length === 0
        ? {}
        : {
            media: Object.freeze(
              sentMedia.map(({ reference, mime, bytes }) =>
                Object.freeze({ reference, mediaType: mime, bytes: String(bytes.byteLength) }),
              ),
            ),
          }),
      ...(omitted.length === 0 ? {} : { omitted: Object.freeze(omitted) }),
      ...(replayFormat === null
        ? {}
        : {
            replayFormat,
            replayPrefix: encoded.replayPrefix,
            ...(encoded.carried.length > 0 ? { replayCarried: true as const } : {}),
          }),
      ...(wire === undefined ? {} : { wire }),
    })
    const uploading = putsFirst(send)
    const materialized = createMaterialized({
      ...input,
      reservation,
      body,
      transmitted: uploading ? null : await transmittedOf(input.route, body),
      receipt,
      diagnostics,
      carried: encoded.carried,
      media: sentMedia,
    })
    handedOver = true
    return { ok: materialized }
  } finally {
    if (!handedOver) reservation.release()
  }
}

const gzipped = promisify(gzip)
const PUT_TIMEOUT_MS = 30_000

const GATEWAY_TAKES_GZIPPED_UP_TO = 8_388_608

type Transmitted = Readonly<{ body: Uint8Array; encoding: 'gzip' | null }>

async function transmittedOf(
  route: Pick<CheckedRoute, 'requestEncoding'>,
  body: Uint8Array,
): Promise<Transmitted> {
  if (route.requestEncoding !== 'gzip' || body.byteLength > GATEWAY_TAKES_GZIPPED_UP_TO)
    return { body, encoding: null }
  return { body: new Uint8Array(await gzipped(body, { level: 1 })), encoding: 'gzip' }
}

type Fitted = Readonly<{
  encoded: Extract<ReturnType<PiRequestSend['encode']>, { ok: unknown }>['ok']
  media: readonly PiMaterializedMedia[]
  omitted: readonly OmittedMedium[]
  body: Uint8Array
}>

type PlaceRead = (place: FitPlace) => Promise<Outcome<PiMaterializedMedia, MaterializeFailure>>

function placeReader(
  send: PiRequestSend,
  read: CheckedConfig['media'],
  signal: AbortSignal,
): PlaceRead {
  const known = new Map<string, PiMaterializedMedia>()
  return async place => {
    const key = referenceKey(place.reference)
    const found = known.get(key)
    if (found !== undefined) return { ok: found }
    // A request with media was refused before this when no source reads them.
    if (read === undefined) throw new Error('a media place has no media source')
    const got = await send.readPlace(read, place, signal)
    if ('ok' in got) known.set(key, got.ok)
    return got
  }
}

type ByteLimits = Readonly<{ request: number | undefined; carried: number | undefined }>

/** The first place that fits with every newer one; none before `from` is read. The newest is bound by the request alone. */
async function fittingFrom(
  from: number,
  limits: ByteLimits,
  input: Readonly<{
    send: PiRequestSend
    places: readonly FitPlace[]
    others: readonly PiMaterializedMedia[]
    unaccepted: TransportDispatch['unaccepted']
    readPlace: PlaceRead
  }>,
): Promise<Outcome<number, MaterializeFailure>> {
  const { send, places, others, unaccepted, readPlace } = input
  const bare = send.encode(others, unaccepted, new Set(places.map(place => place.block)))
  if ('failure' in bare) return { failure: bare.failure }
  const most =
    limits.request === undefined
      ? Number.POSITIVE_INFINITY
      : imageBudget(limits.request, serializeBody(bare.ok.body).byteLength)
  const carried = Math.min(most, limits.carried ?? most)
  let kept = 0
  let fitting = places.length
  for (const [index, place] of [...places.entries()].slice(from).reverse()) {
    const one = await readPlace(place)
    if (!('ok' in one)) return one
    kept += IMAGE_PART_OVERHEAD_BYTES + base64Bytes(one.ok.bytes.byteLength)
    if (kept > (index === places.length - 1 ? most : carried)) break
    fitting = index
  }
  return { ok: fitting }
}

function afterImages(places: readonly FitPlace[], images: number): number {
  if (images === 0) return 0
  let seen = 0
  for (const [index, place] of places.entries()) {
    if (place.image) seen += 1
    if (seen === images) return index + 1
  }
  return places.length
}

/** Where the kept places begin: at a cut place, with no more images than the model takes and no more bytes than fit. */
async function cutFor(
  bytes: ByteLimits,
  input: Parameters<typeof fittingFrom>[2],
): Promise<Outcome<number, MaterializeFailure>> {
  const { places } = input
  const { imageCount } = input.send
  const images = places.filter(place => place.image).length
  const limits: readonly ImageLimit[] = [
    ...(imageCount === undefined
      ? []
      : [{ takes: places.map(place => (place.image ? 1 : 0)), most: imageCount }]),
    ...(bytes.request === undefined
      ? []
      : [{ takes: places.map(place => place.weight), most: imageRoom(bytes.request) }]),
    ...(bytes.carried === undefined
      ? []
      : [{ takes: places.map(place => place.weight), most: bytes.carried }]),
  ]
  const line = sharedLine(limits)
  const counted = cutOf({
    ...line,
    needed: afterImages(places, imagesOverCount(images, imageCount)),
  })
  if (bytes.request === undefined && bytes.carried === undefined) return { ok: counted }
  const fitting = await fittingFrom(counted, bytes, input)
  if (!('ok' in fitting)) return fitting
  return { ok: cutOf({ ...line, needed: fitting.ok }) }
}

function omittedOf(left: readonly FitPlace[]): readonly OmittedMedium[] {
  const omitted = new Map<string, OmittedMedium>()
  for (const { reference, block } of left)
    omitted.set(referenceKey(reference), {
      reference,
      reason: 'request-over-limit',
      placeholder: omittedTextOf(block),
    })
  return [...omitted.values()]
}

/** Keeps the newest places the budget takes, from a cut place on, and encodes that one body. */
async function fitPlaces(
  input: Readonly<{
    send: PiRequestSend
    read: CheckedConfig['media']
    others: readonly PiMaterializedMedia[]
    unaccepted: TransportDispatch['unaccepted']
    continued: ContinuedMarks | undefined
    keepAlive: true | undefined
    signal: AbortSignal
    limits: ByteLimits
  }>,
): Promise<Outcome<Fitted, MaterializeFailure>> {
  const { send, others, unaccepted, limits, continued } = input
  const unbound = limits.request === undefined && limits.carried === undefined
  const places = unbound ? send.places.filter(place => place.image) : send.places
  const readPlace = placeReader(send, input.read, input.signal)
  const cut =
    places.length === 0
      ? { ok: 0 }
      : await cutFor(limits, { send, places, others, unaccepted, readPlace })
  if (!('ok' in cut)) return cut
  const left = places.slice(0, cut.ok)
  const leaving = new Set<FitPlace>(left)
  const sent = new Map(others.map(each => [referenceKey(each.reference), each]))
  for (const place of send.places.filter(each => !leaving.has(each))) {
    const one = await readPlace(place)
    if (!('ok' in one)) return one
    sent.set(referenceKey(place.reference), one.ok)
  }
  const media = send.references.flatMap(reference => sent.get(referenceKey(reference)) ?? [])
  const encoded = send.encode(
    media,
    unaccepted,
    left.length === 0 ? undefined : new Set(left.map(place => place.block)),
    continued,
    input.keepAlive,
  )
  if ('failure' in encoded) return { failure: encoded.failure }
  return {
    ok: {
      encoded: encoded.ok,
      media,
      omitted: omittedOf(left),
      body: serializeBody(encoded.ok.body),
    },
  }
}

/** The queue names the model in the path of its address; every other interface is addressed as routed. */
function headerOf(input: MaterializeInput): Outcome<string | null, SendEnd> {
  const { config, route } = input
  const secrets = config.credential.read()
  const secret = route.auth === null ? null : secrets?.get(route.auth.item)
  if (secrets === undefined || secret === undefined)
    return { failure: { kind: 'credential-missing' } }
  return {
    ok: secret === null ? null : `${route.auth?.kind === 'key' ? 'Key' : 'Bearer'} ${secret}`,
  }
}

function addressOf(route: MaterializeInput['route'], send: PiRequestSend, supplier: Supplier): URL {
  if (send.endpoint !== 'queue') return route.url
  const url = new URL(route.url)
  const base = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`
  url.pathname = base + supplier.model.split('/').map(encodeURIComponent).join('/')
  return url
}

function tell(
  observer: CheckedConfig['onConnectRetry'],
  event: Parameters<NonNullable<CheckedConfig['onConnectRetry']>>[0],
): void {
  try {
    observer?.(Object.freeze({ ...event }))
  } catch {}
}

function capacityUnavailable(diagnostic: 'cancelled' | 'network-closed'): TransportFailure {
  return { kind: 'unavailable', dependency: 'connection-capacity', diagnostic }
}

type Held = Extract<MaterializedPhase, Readonly<{ kind: 'held' }>>
type Sending = MaterializeInput &
  Readonly<{ diagnostics: readonly ProviderDiagnostic[]; carried: readonly CarriedState[] }>

function exchangeOf(
  input: Sending,
  held: Held,
  transmitted: Transmitted,
  header: string | null,
  signal: AbortSignal,
):
  | Readonly<{ exchange: HttpExchange; facts: AsyncIterable<SentFact> }>
  | Readonly<{ refused: SendEnd }> {
  const { config, route } = input
  const decoder = input.send.createDecoder(route.accounting)
  const exchangeInput = {
    url: addressOf(route, input.send, input.supplier),
    headers: {
      ...(header !== null && { authorization: header }),
      'content-type': 'application/json',
      ...(transmitted.encoding !== null && { 'content-encoding': transmitted.encoding }),
      accept:
        route.framing === 'whole' || route.framing === 'job'
          ? 'application/json'
          : route.framing === 'media'
            ? '*/*'
            : 'text/event-stream',
    },
    body: transmitted.body,
    connectTimeoutMs: config.limits.connectTimeoutMs,
    streamStallTimeoutMs: config.limits.streamStallTimeoutMs,
    maxErrorBodyBytes: config.limits.maxErrorBodyBytes,
  }
  const started = startExchange(
    config.network,
    { ...exchangeInput, reservation: held.reservation },
    signal,
  )
  if (started.kind === 'refused') return { refused: endOfRefusal(started.reason) }
  const connectRetries: ConnectRetryReason[] = []
  const exchange =
    config.limits.connectRetry === undefined || config.limits.connectRetry.backoffMs.length === 0
      ? started.exchange
      : retryBeforeRequestSent({
          capacity: config.network.capacity,
          diagnostics: {
            emit: event => {
              config.network.diagnostics.emit(event)
              if (event.kind !== 'connect-retry') return
              connectRetries.push(event.reason)
              tell(config.onConnectRetry, event)
            },
          },
          closed: () => config.network.closed,
          first: started.exchange,
          startAgain: (reservation, again) =>
            startExchange(config.network, { ...exchangeInput, reservation }, again),
          backoffMs: config.limits.connectRetry.backoffMs,
          signal,
        })
  const facts = factsOfSend({
    exchange,
    decoder,
    route,
    limits: input.send.frameLimits ?? {
      maxEventBytes: config.limits.json.maxBytes,
      json: config.limits.json,
    },
    diagnostics: input.diagnostics,
    carried: input.carried,
    onResponseBody: config.onResponseBody,
    connectRetries: () => connectRetries,
    resources: config.network,
    requestBytes: held.body.byteLength,
  })
  return { exchange, facts }
}

const putsFirst = ({ uploads, filed }: PiRequestSend): boolean =>
  filed !== undefined || (uploads !== undefined && uploads.media.length + uploads.made.length > 0)

function uploadedBody(
  input: MaterializeInput & Readonly<{ media: readonly PiMaterializedMedia[] }>,
  held: Held,
  header: string | null,
  signal: AbortSignal,
): Promise<Outcome<Uint8Array, SendEnd>> {
  const { config, route } = input
  const { filed, uploads } = input.send
  if (filed !== undefined)
    return putBatchFile(
      config.network,
      {
        ...filed,
        header,
        line: held.body,
        timeoutMs: config.limits.connectTimeoutMs ?? PUT_TIMEOUT_MS,
      },
      signal,
    )
  if (uploads === undefined) throw new Error('a send that puts nothing first is sent as it is')
  if (route.uploads === undefined)
    throw new Error('a send that uploads has a route without a store')
  return uploadAll(
    config.network,
    {
      store: route.uploads,
      header,
      uploads,
      media: input.media,
      body: held.body,
      now: config.now,
      timeoutMs: config.limits.connectTimeoutMs,
    },
    signal,
  )
}

async function stopExchange(exchange: HttpExchange | null): Promise<void> {
  if (exchange === null) return
  exchange.stop()
  await exchange.stopped
}

function createMaterialized(
  input: MaterializeInput &
    Readonly<{
      reservation: ConnectionReservation
      body: Uint8Array
      transmitted: Transmitted | null
      receipt: MaterializationReceipt
      diagnostics: readonly ProviderDiagnostic[]
      carried: readonly CarriedState[]
      media: readonly PiMaterializedMedia[]
    }>,
): MaterializedHandle {
  let phase: MaterializedPhase = {
    kind: 'held',
    reservation: input.reservation,
    body: input.body,
    transmitted: input.transmitted,
  }

  function send(
    held: Held,
    transmitted: Transmitted,
    header: string | null,
    signal: AbortSignal,
  ): AsyncIterable<SentFact> {
    if (signal.aborted || input.config.network.closed)
      return refusedBeforeSend(held, { kind: 'stopped' })
    const sent = exchangeOf(input, held, transmitted, header, signal)
    if ('refused' in sent) return endedBeforeSend(sent.refused)
    phase = { kind: 'started', exchange: sent.exchange }
    return sent.facts
  }

  function refusedBeforeSend(held: Held, end: SendEnd): AsyncIterable<SentFact> {
    held.reservation.release()
    return endedBeforeSend(end)
  }

  function uploadThenSend(
    held: Held,
    header: string | null,
    signal: AbortSignal,
  ): AsyncIterable<SentFact> {
    const stop = new AbortController()
    const both = AbortSignal.any([signal, stop.signal])
    const body = uploadedBody(input, held, header, both).then(async got =>
      'ok' in got
        ? { ok: { body: got.ok, transmitted: await transmittedOf(input.route, got.ok) } }
        : got,
    )
    const done = body.then(
      () => undefined,
      () => undefined,
    )
    phase = { kind: 'uploading', reservation: held.reservation, stop, done }
    return afterUploads(held, header, body, both)
  }

  async function* afterUploads(
    held: Held,
    header: string | null,
    body: Promise<Outcome<Readonly<{ body: Uint8Array; transmitted: Transmitted }>, SendEnd>>,
    signal: AbortSignal,
  ): AsyncGenerator<SentFact, void, undefined> {
    const got = await body.catch((error: unknown) => {
      held.reservation.release()
      throw error
    })
    if (phase.kind !== 'uploading') return yield* refusedBeforeSend(held, { kind: 'stopped' })
    phase = { kind: 'started', exchange: null }
    if (!('ok' in got)) return yield* refusedBeforeSend(held, got.failure)
    yield* send({ ...held, body: got.ok.body }, got.ok.transmitted, header, signal)
  }

  return {
    receipt: input.receipt,
    start(signal: AbortSignal): AsyncIterable<SentFact> {
      const current = phase
      switch (current.kind) {
        case 'held':
          break
        case 'uploading':
        case 'started':
          return noFacts()
        case 'closed':
          return endedBeforeSend({ kind: 'stopped' })
        default: {
          const _exhaustive: never = current
          return _exhaustive
        }
      }
      phase = { kind: 'started', exchange: null }
      if (signal.aborted || input.config.network.closed)
        return refusedBeforeSend(current, { kind: 'stopped' })
      const authorized = headerOf(input)
      if (!('ok' in authorized)) return refusedBeforeSend(current, authorized.failure)
      if (putsFirst(input.send)) return uploadThenSend(current, authorized.ok, signal)
      if (current.transmitted === null)
        throw new Error('a send without uploads holds the bytes it transmits')
      try {
        return send(current, current.transmitted, authorized.ok, signal)
      } catch (error) {
        current.reservation.release()
        throw error
      }
    },
    close() {
      const current = phase
      switch (current.kind) {
        case 'closed':
          return current.done
        case 'held':
          current.reservation.release()
          phase = { kind: 'closed', done: Promise.resolve() }
          return phase.done
        case 'uploading': {
          current.stop.abort()
          const done = current.done.then(() => current.reservation.release())
          phase = { kind: 'closed', done }
          return done
        }
        case 'started': {
          const done = stopExchange(current.exchange)
          phase = { kind: 'closed', done }
          return done
        }
        default: {
          const _exhaustive: never = current
          return _exhaustive
        }
      }
    },
  }
}

function endOfRefusal(reason: ExchangeRefusal): SendEnd {
  switch (reason) {
    case 'cancelled':
    case 'resources-closed':
      return { kind: 'stopped' }
    case 'invalid-header':
      return { kind: 'credential-unusable' }
    case 'invalid-url':
    case 'invalid-body':
    case 'invalid-limit':
    case 'reservation-unusable':
      throw new Error(`the exchange of a checked send was refused as ${reason}`)
    default: {
      const _exhaustive: never = reason
      return _exhaustive
    }
  }
}
