import type {
  ConnectRetryReason,
  MaterializationReceipt,
  Supplier,
  TransportFailure,
} from '@omne-harness/model-contract'
import type {
  MaterializeFailure,
  MaterializedTransport,
  OmittedMedium,
  ProviderDiagnostic,
  TransportDispatch,
  SentFact,
} from '@omne-harness/model-contract/provider'
import type { ContentReference } from '@omne-harness/content-block'
import type { Outcome } from '@omne-harness/operation-result'
import type { ConnectionReservation } from './capacity.ts'
import type { CheckedConfig, CheckedRoute } from './config.ts'
import { startExchange, type ExchangeRefusal, type HttpExchange } from './http.ts'
import { endedBeforeSend, factsOfSend, noFacts } from './fact-stream.ts'
import { retryBeforeRequestSent } from './retry.ts'
import { bodyDigest, serializeBody } from './payload.ts'
import type { PiRequestSend } from './send.ts'
import type { PiMaterializedMedia } from './family.ts'
import { MEDIA_OMITTED_TEXT, fitMedia, referenceKey, type FitStep } from './media-fit.ts'
import type { SendEnd } from './termination.ts'

export type MaterializedHandle = MaterializedTransport

export type MaterializeInput = Readonly<{
  config: CheckedConfig
  route: CheckedRoute & Readonly<{ framing: 'events' | 'whole' | 'job' }>
  supplier: Supplier
  resent: TransportDispatch['resent']
  send: PiRequestSend
  signal: AbortSignal
}>

type MaterializedPhase =
  | Readonly<{ kind: 'held'; reservation: ConnectionReservation; body: Uint8Array }>
  | Readonly<{ kind: 'started'; exchange: HttpExchange | null }>
  | Readonly<{ kind: 'closed'; done: Promise<void> }>

export async function materialize(
  input: MaterializeInput,
): Promise<Outcome<MaterializedHandle, MaterializeFailure>> {
  const { config, supplier, resent, send, signal } = input
  const reservation = await config.network.capacity.reserve(signal)
  if (reservation === undefined)
    return { failure: capacityUnavailable(signal.aborted ? 'cancelled' : 'network-closed') }
  let handedOver = false
  try {
    if (signal.aborted) return { failure: capacityUnavailable('cancelled') }
    const media = await send.media(config.media, signal)
    if (!('ok' in media)) return media
    const initial = send.encode(media.ok, resent)
    if (!('ok' in initial)) return initial
    let encoded = initial.ok
    let sentMedia: readonly PiMaterializedMedia[] = media.ok
    const omitted: OmittedMedium[] = []
    let body = serializeBody(initial.ok.body)
    const limit = send.requestBytes ?? config.limits.maxRequestBytes
    if (limit !== undefined && body.byteLength > limit && send.subjects.length > 0) {
      const fitted = await fitToLimit({
        send,
        read: config.media,
        media: media.ok,
        resent,
        signal,
        limit,
        baseline: body.byteLength,
      })
      if ('failure' in fitted) return fitted
      encoded = fitted.ok.encoded
      sentMedia = fitted.ok.media
      omitted.push(...fitted.ok.omitted)
      body = fitted.ok.body
    }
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
            ...(encoded.replayCarried ? { replayCarried: true as const } : {}),
          }),
    })
    const materialized = createMaterialized({
      ...input,
      reservation,
      body,
      receipt,
      diagnostics,
      replayCarried: encoded.replayCarried,
    })
    handedOver = true
    return { ok: materialized }
  } finally {
    if (!handedOver) reservation.release()
  }
}

type Fitted = Readonly<{
  encoded: Extract<ReturnType<PiRequestSend['encode']>, { ok: unknown }>['ok']
  media: readonly PiMaterializedMedia[]
  omitted: readonly OmittedMedium[]
  body: Uint8Array
}>

/** Cuts the oldest images of a request until its body fits the limit, then encodes that one body. */
async function fitToLimit(
  input: Readonly<{
    send: PiRequestSend
    read: CheckedConfig['media']
    media: readonly PiMaterializedMedia[]
    resent: TransportDispatch['resent']
    signal: AbortSignal
    limit: number
    baseline: number
  }>,
): Promise<Outcome<Fitted, MaterializeFailure>> {
  const { send, read, media, resent, signal, limit, baseline } = input
  const byKey = new Map(media.map(each => [referenceKey(each.reference), each]))
  const steps = new Map<string, PiMaterializedMedia | null>()
  const plannedOf = async (
    targets: ReadonlyMap<string, FitStep>,
  ): Promise<readonly PiMaterializedMedia[] | null> => {
    const planned: PiMaterializedMedia[] = []
    for (const each of media) {
      const step = targets.get(referenceKey(each.reference))
      if (step === undefined) {
        planned.push(each)
        continue
      }
      const name = `${referenceKey(each.reference)}\n${step.maxWidth}x${step.maxHeight}`
      let found = steps.get(name)
      if (found === undefined) {
        const got = await send.readTarget(read, each.reference, step, signal)
        found = 'ok' in got ? got.ok : null
        steps.set(name, found)
      }
      if (found === null) return null
      planned.push(found)
    }
    return planned
  }
  const referencesOfKeys = (keys: readonly string[]): readonly ContentReference[] =>
    keys.flatMap(key => {
      const found = byKey.get(key)
      return found === undefined ? [] : [found.reference]
    })
  const plan = await fitMedia({
    subjects: send.subjects.map(referenceKey),
    limit,
    baseline,
    bodyBytes: async ({ targets, omitted }) => {
      const planned = await plannedOf(targets)
      if (planned === null) return null
      const encoded = send.encode(planned, resent, referencesOfKeys(omitted))
      if (!('ok' in encoded)) return null
      return serializeBody(encoded.ok.body).byteLength
    },
  })
  if (plan.bytes > limit)
    return {
      failure: {
        kind: 'over-limit',
        metric: 'request-bytes',
        limit: String(limit),
        actual: String(plan.bytes),
      },
    }
  const planned = await plannedOf(plan.targets)
  if (planned === null)
    return {
      failure: {
        kind: 'unavailable',
        dependency: 'model-media',
        diagnostic: 'media-step-vanished',
      },
    }
  const omittedReferences = referencesOfKeys(plan.omitted)
  const encoded = send.encode(planned, resent, omittedReferences)
  if ('failure' in encoded) return { failure: encoded.failure }
  const body = serializeBody(encoded.ok.body)
  const left = new Set(plan.omitted)
  return {
    ok: {
      encoded: encoded.ok,
      media: planned.filter(each => !left.has(referenceKey(each.reference))),
      omitted: omittedReferences.map(reference => ({
        reference,
        reason: 'request-over-limit' as const,
        placeholder: MEDIA_OMITTED_TEXT,
      })),
      body,
    },
  }
}

/** A job-framed interface names the model in the path of its address; every other interface is addressed as routed. */
function addressOf(route: MaterializeInput['route'], supplier: Supplier): URL {
  if (route.framing !== 'job') return route.url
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

function createMaterialized(
  input: MaterializeInput &
    Readonly<{
      reservation: ConnectionReservation
      body: Uint8Array
      receipt: MaterializationReceipt
      diagnostics: readonly ProviderDiagnostic[]
      replayCarried: boolean
    }>,
): MaterializedHandle {
  let phase: MaterializedPhase = {
    kind: 'held',
    reservation: input.reservation,
    body: input.body,
  }

  function send(
    held: Extract<MaterializedPhase, Readonly<{ kind: 'held' }>>,
    signal: AbortSignal,
  ): AsyncIterable<SentFact> {
    const { config, route } = input
    if (signal.aborted || config.network.closed) return refusedBeforeSend(held, { kind: 'stopped' })
    const secrets = config.credential.read()
    const secret = route.auth === null ? null : secrets?.get(route.auth.item)
    if (secrets === undefined || secret === undefined)
      return refusedBeforeSend(held, { kind: 'credential-missing' })
    const decoder = input.send.createDecoder(route.accounting)
    const exchangeInput = {
      url: addressOf(route, input.supplier),
      headers: {
        ...(secret !== null && {
          authorization: `${route.auth?.kind === 'key' ? 'Key' : 'Bearer'} ${secret}`,
        }),
        'content-type': 'application/json',
        accept:
          route.framing === 'whole' || route.framing === 'job'
            ? 'application/json'
            : 'text/event-stream',
      },
      body: held.body,
      connectTimeoutMs: config.limits.connectTimeoutMs,
      streamStallTimeoutMs: config.limits.streamStallTimeoutMs,
      maxErrorBodyBytes: config.limits.maxErrorBodyBytes,
    }
    const started = startExchange(
      config.network,
      { ...exchangeInput, reservation: held.reservation },
      signal,
    )
    if (started.kind === 'refused') return endedBeforeSend(endOfRefusal(started.reason))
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
    phase = { kind: 'started', exchange }
    return factsOfSend({
      exchange,
      decoder,
      route,
      limits:
        input.send.frameLimits === undefined
          ? config.limits
          : { ...config.limits, ...input.send.frameLimits },
      diagnostics: input.diagnostics,
      replayCarried: input.replayCarried,
      onResponseBody: config.onResponseBody,
      connectRetries: () => connectRetries,
    })
  }

  function refusedBeforeSend(
    held: Extract<MaterializedPhase, Readonly<{ kind: 'held' }>>,
    end: SendEnd,
  ): AsyncIterable<SentFact> {
    held.reservation.release()
    return endedBeforeSend(end)
  }

  async function stopExchange(exchange: HttpExchange | null): Promise<void> {
    if (exchange === null) return
    exchange.stop()
    await exchange.stopped
  }

  return {
    receipt: input.receipt,
    start(signal: AbortSignal): AsyncIterable<SentFact> {
      const current = phase
      switch (current.kind) {
        case 'held':
          break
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
      try {
        return send(current, signal)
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
