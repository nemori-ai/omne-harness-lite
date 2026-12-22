import {
  storingProducts,
  type CurrentProductStore,
  type SendResource,
  type SendResources,
} from '@omne-harness/model'
import { isDeepStrictEqual } from 'node:util'
import type {
  DispatchId,
  FixedModelRequest,
  ModelCallId,
  ModelFailure,
  TransportFailure,
} from '@omne-harness/model-contract'
import {
  isJudgedModelRequest,
  type MaterializedLiveTransport,
  type MaterializedTransport,
  type ModelMediaSource,
  type ModelTransport,
  type PreparedTransport,
  type SendDemand,
} from '@omne-harness/model-contract/provider'
import {
  createPiTransport,
  type NetworkResources,
  type PiCredentialSlot,
  type PiFamilyContributions,
  type PiRoute,
  type PiTransport,
  type PiTransportConfig,
  type PiTransportLimits,
} from '@omne-harness/pi-ai-transport'
import {
  materializationRecords,
  SOURCE_UNAVAILABLE,
  type PiMaterializationOptions,
  type ModelMaterializationEvidenceReader,
} from './materialization-proof.ts'
import {
  receiveRecords,
  recordingFacts,
  type ModelReceiveEvidenceReader,
} from './receive-evidence.ts'

type Materialized = MaterializedTransport | MaterializedLiveTransport

export function demandOf<P>(input: SendDemand<P>): SendDemand<P> {
  const { principal, tenant, execution, request, ...binding } = input
  return {
    ...structuredClone(binding),
    request: isJudgedModelRequest(request) ? request : structuredClone(request),
    principal,
    tenant,
    execution: { ...execution },
  }
}

export const sameRequest = (given: FixedModelRequest, held: FixedModelRequest): boolean =>
  given === held || isDeepStrictEqual(given, held)
type Secrets = ReadonlyMap<string, string>

export type RequestDisclosure = (request: FixedModelRequest) => TransportFailure | null

export type CurrentMediaSource<P> = () => ModelMediaSource<P> | null

export type PiSendResourcesConfig<P = unknown> = Readonly<{
  network: NetworkResources
  families: PiFamilyContributions
  routes: Readonly<Record<string, PiRoute>>
  limits: PiTransportLimits
  now: PiTransportConfig['now']
  materialization: PiMaterializationOptions
  requestDisclosure?: RequestDisclosure
  onConnectRetry?: (retry: ConnectRetryReport) => void
  media?: CurrentMediaSource<P>
  products?: CurrentProductStore<P>
}>

export type ConnectRetryReport = Readonly<{
  call: ModelCallId
  dispatch: DispatchId
  attempt: number
  delayMs: number
  reason: 'connect-failed' | 'connect-timeout'
}>

export type PiSendResources<P> = SendResources<P> &
  Readonly<{
    materialization: ModelMaterializationEvidenceReader
    receive: ModelReceiveEvidenceReader
    close(): Promise<void>
  }>

export type SendResourceDefectReason = 'foreign-materialization' | 'resource-released'

export class SendResourceDefect extends Error {
  readonly reason: SendResourceDefectReason
  constructor(reason: SendResourceDefectReason) {
    super(`model-host-local send resource: ${reason}`)
    this.name = 'SendResourceDefect'
    this.reason = reason
  }
}

type AcquireResult = Awaited<ReturnType<SendResources<unknown>['acquire']>>

const CLOSED: ModelFailure = Object.freeze({
  kind: 'unavailable',
  dependency: 'pi-send-resources',
  diagnostic: 'send-resources-closed',
})

const EMPTY_SLOT: PiCredentialSlot = Object.freeze({ read: () => undefined })

type MediaRead = NonNullable<PiTransportConfig['media']>
/** Reads for one send: its access is bound here, and the source is the one there at each read. */
function mediaReadOf<P>(current: CurrentMediaSource<P>, demand: SendDemand<P>): MediaRead {
  const { principal, tenant } = demand
  return async (reference, limits, signal) => {
    const source = current()
    if (source === null)
      return { failure: { kind: 'unavailable', diagnostic: 'media-source-absent' } }
    return source.open({ principal, tenant, reference, limits }, signal)
  }
}

export function createPiSendResources<P>(config: PiSendResourcesConfig<P>): PiSendResources<P> {
  return sendResourcesOver<P>({ config, createTransport: createPiTransport })
}

function connectRetryOf<P>(
  report: PiSendResourcesConfig<P>['onConnectRetry'],
  demand: SendDemand<P>,
): Pick<PiTransportConfig, 'onConnectRetry'> {
  if (report === undefined) return {}
  return {
    onConnectRetry: ({ attempt, delayMs, reason }) =>
      report({ call: demand.call, dispatch: demand.dispatch, attempt, delayMs, reason }),
  }
}

export function sendResourcesOver<P>(
  input: Readonly<{
    config: PiSendResourcesConfig<P>
    createTransport: (config: PiTransportConfig) => PiTransport
  }>,
): PiSendResources<P> {
  const { config, createTransport } = input
  const { onConnectRetry, requestDisclosure, media, products, ...transportBase } = config
  const proofs = materializationRecords(config.materialization)
  const receipts = receiveRecords({ execution: config.materialization.execution })
  // The probe checks the configuration once, so a bad route or limit fails the assembly, not the
  // first send. It is never used; its close is awaited by close.
  const probe = createTransport({ ...transportBase, credential: EMPTY_SLOT })
  const probeClosed: Promise<unknown> = probe.close().then(
    () => null,
    (error: unknown) => error ?? new Error('pi transport probe close failed'),
  )
  const open = new Set<SendResource>()
  let closing: Promise<void> | undefined
  const transportFor = (secrets: Secrets) =>
    createTransport({ ...transportBase, credential: { read: () => secrets } })

  function acquireOne(demand: SendDemand<P>, owner: object): SendResource {
    let secrets: ReadonlyMap<string, string> | undefined
    const produced = new WeakSet<Materialized>()
    let released: Promise<void> | undefined
    let inactive = false
    let preparation: ReturnType<ModelTransport['prepare']> | undefined
    const received = receipts.open(owner, demand)
    const pi = createTransport({
      ...transportBase,
      credential: { read: () => secrets },
      onResponseBody: () => received?.bodyClaimed(),
      ...(media === undefined ? {} : { media: mediaReadOf(media, demand) }),
      ...connectRetryOf(onConnectRetry, demand),
    })
    const transport: ModelTransport = {
      prepare(request, supplier, dispatch) {
        if (inactive) return Promise.resolve({ failure: SOURCE_UNAVAILABLE })
        // The resource prepares the demand it was acquired for; what the dispatch leaves out is
        // the send boundary's, from the durable record of the dispatch.
        if (!sameRequest(request, demand.request) || !isDeepStrictEqual(supplier, demand.supplier))
          return Promise.resolve({
            failure: { kind: 'invalid', field: 'demand', reason: 'binding' },
          })
        preparation ??= (async () => {
          const refusal = requestDisclosure?.(request)
          if (refusal !== undefined && refusal !== null) return { failure: refusal }
          const prepared = await pi.transport.prepare(request, supplier, dispatch)
          if (!('ok' in prepared)) return prepared
          if (inactive) {
            await prepared.ok.close()
            return { failure: SOURCE_UNAVAILABLE }
          }
          return {
            ok: recordingPrepared(prepared.ok, produced, materialized => {
              if (inactive) return SOURCE_UNAVAILABLE
              return proofs.record(owner, demand, materialized.receipt)
            }),
          }
        })()
        return preparation
      },
    }
    // The secrets are readable only while the request starts or the session opens.
    function withSecrets<T>(materialized: Materialized, value: Secrets, begin: () => T): T {
      if (inactive) throw new SendResourceDefect('resource-released')
      if (!produced.has(materialized)) throw new SendResourceDefect('foreign-materialization')
      secrets = value
      try {
        return begin()
      } finally {
        secrets = undefined
      }
    }
    const resource: SendResource = {
      transport,
      startWithCredential: (materialized, value, signal) =>
        withSecrets(materialized, value, () => {
          const facts = storingProducts(materialized.start(signal), demand, products, signal)
          return received === null ? facts : recordingFacts(facts, received)
        }),
      openWithCredential: (materialized, value, signal) =>
        withSecrets(materialized, value, () => materialized.open(signal)),
      release() {
        inactive = true
        proofs.release(owner, demand)
        receipts.release(owner, demand)
        released ??= (async () => {
          open.delete(resource)
          await pi.close()
        })()
        return released
      },
    }
    open.add(resource)
    return resource
  }

  async function closeAll(): Promise<void> {
    const releases = await Promise.allSettled([...open].map(resource => resource.release()))
    const probeFailure = await probeClosed
    const failed = releases.find(release => release.status === 'rejected')
    if (failed !== undefined) throw failed.reason
    if (probeFailure !== null) throw probeFailure
  }

  return {
    materialization: proofs.reader,
    receive: receipts.reader,
    async acquire(input): Promise<AcquireResult> {
      if (closing !== undefined) return { failure: CLOSED }
      const qualification = config.materialization.execution(input.execution)
      if ('failure' in qualification) return qualification
      const demand = demandOf(input)
      const owner = {}
      const failure = proofs.reserve(owner, demand)
      if (failure !== null) return { failure }
      try {
        return { ok: acquireOne(demand, owner) }
      } catch (error) {
        proofs.release(owner, demand)
        throw error
      }
    },
    ...upstreamPorts(transportFor, () => closing !== undefined, products),
    close() {
      closing ??= closeAll()
      return closing
    },
  }
}

function upstreamPorts<P>(
  transportFor: (secrets: Secrets) => PiTransport,
  closed: () => boolean,
  products: CurrentProductStore<P> | undefined,
): Pick<SendResources<P>, 'lookupCost' | 'follow' | 'cancelJob' | 'dropJob'> {
  const refused = { kind: 'unavailable' as const, diagnostic: 'send-resources-closed' }
  return {
    async lookupCost({ supplier, request, job, secrets }, signal) {
      if (closed()) return refused
      return viaTransport(transportFor(secrets), pi =>
        pi.lookupCost(supplier, { request, job }, signal),
      )
    },
    async follow({ supplier, job, secrets, demand }, signal) {
      if (closed()) return refused
      const answer = await viaTransport(transportFor(secrets), async ({ transport }) =>
        transport.follow === undefined
          ? { kind: 'unavailable' as const, diagnostic: 'job-follow-unsupported' }
          : transport.follow(demand.request, supplier, job, signal),
      )
      if (answer.kind !== 'finished') return answer
      return {
        kind: 'finished' as const,
        facts: storingProducts(answer.facts, demand, products, signal),
      }
    },
    async cancelJob({ supplier, job, secrets }, signal) {
      if (closed()) return 'unavailable' as const
      return viaTransport(transportFor(secrets), async ({ transport }) =>
        transport.cancelJob === undefined
          ? ('unsupported' as const)
          : transport.cancelJob(supplier, job, signal),
      )
    },
    async dropJob({ supplier, job, secrets }, signal) {
      if (closed()) return 'unavailable' as const
      return viaTransport(transportFor(secrets), async ({ transport }) =>
        transport.dropJob === undefined
          ? ('unsupported' as const)
          : transport.dropJob(supplier, job, signal),
      )
    },
  }
}

async function viaTransport<R>(pi: PiTransport, use: (pi: PiTransport) => Promise<R>): Promise<R> {
  try {
    return await use(pi)
  } finally {
    await pi.close()
  }
}

function recordingPrepared(
  prepared: PreparedTransport,
  produced: WeakSet<Materialized>,
  record: (materialized: Materialized) => TransportFailure | null,
): PreparedTransport {
  let result: ReturnType<PreparedTransport['materialize']> | undefined
  return {
    materialize(signal) {
      result ??= (async () => {
        const materialized = await prepared.materialize(signal)
        if ('failure' in materialized) return materialized
        const failure = record(materialized.ok)
        if (failure !== null) {
          await materialized.ok.close()
          return { failure }
        }
        produced.add(materialized.ok)
        return materialized
      })()
      return result
    },
    close: () => prepared.close(),
  }
}
