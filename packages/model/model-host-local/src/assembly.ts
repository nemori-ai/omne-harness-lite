import {
  createModelPreparationResources,
  createModelSendBoundary,
  createWarmFirstGate,
  type KeepAlivePolicy,
  type ModelSendBoundaryOptions,
  type SendCoordinator,
  type SupplierPort,
} from '@omne-harness/model'
import type { ModelFailure, ModelPreparationResources } from '@omne-harness/model-contract'
import type {
  CredentialPort,
  ModelClock,
  ModelCommands,
  ModelSendBoundary,
} from '@omne-harness/model-contract/provider'
import {
  chatBindingsOf,
  createNetworkResources,
  type NetworkConfig,
  type NetworkResources,
  type PiFamilyContributions,
  type PiRoute,
  type PiTransportLimits,
} from '@omne-harness/pi-ai-transport'
import {
  createPiSendResources,
  type ConnectRetryReport,
  type PiSendResources,
  type PiSendResourcesConfig,
} from './send-resources.ts'
import type {
  ModelMaterializationEvidenceReader,
  PiMaterializationOptions,
} from './materialization-proof.ts'
import type { ModelReceiveEvidenceReader } from './receive-evidence.ts'

const ASSEMBLY_CLOSED: ModelFailure = Object.freeze({
  kind: 'unavailable',
  dependency: 'model-host-local',
  diagnostic: 'assembly-closed',
})

export type LocalModelConfig<P> = Readonly<{
  credentials: CredentialPort<P>
  commands: ModelCommands<P>
  coordinator: SendCoordinator<P>
  /** The clock of Model: the marks of a continued request are aged by it, as the moment of a send is taken from it. */
  clock: Pick<ModelClock, 'now'>
  families: PiFamilyContributions
  network: NetworkConfig
  routes: Readonly<Record<string, PiRoute>>
  transportLimits: PiTransportLimits
  maxRetainedAttempts: number
  materialization: PiMaterializationOptions
  requestDisclosure?: PiSendResourcesConfig['requestDisclosure']
  onConnectRetry?: (retry: ConnectRetryReport) => void
  /** Awaited before a request starts or a live session opens; a rejection keeps it from starting. */
  beforeStart?: ModelSendBoundaryOptions<P>['beforeStart']
  /** How long a first request waits for another that writes the same beginning; absent, none waits. */
  warmFirst?: Readonly<{ waitMs: number }>
  /** How a chain is kept warm; absent, none is kept. */
  keepAlive?: KeepAlivePolicy
  /** The side holding the devices of direct live calls, read at each send. */
  handshake?: ModelSendBoundaryOptions<P>['handshake']
  handshakeWait?: ModelSendBoundaryOptions<P>['handshakeWait']
  media?: PiSendResourcesConfig<P>['media']
  products?: PiSendResourcesConfig<P>['products']
  preparation: Readonly<{
    maxCitedCalls: number
    supplierOf: SupplierPort<P>
  }>
}>

export type LocalModel<P> = Readonly<{
  send: ModelSendBoundary<P>
  materialization: ModelMaterializationEvidenceReader
  receive: ModelReceiveEvidenceReader
  preparation: ModelPreparationResources<P>
  close(): Promise<void>
}>

type ClosableNetwork = Readonly<{ close(): Promise<void> }>

export type AssemblyFactories<P, N extends ClosableNetwork> = Readonly<{
  createNetwork(config: NetworkConfig): N
  createSendResources(
    config: Omit<PiSendResourcesConfig<P>, 'network'> & { network: N },
  ): PiSendResources<P>
}>

export function assembleLocalModel<P>(config: LocalModelConfig<P>): LocalModel<P> {
  return assembleOver<P, NetworkResources>({
    config,
    factories: {
      createNetwork: createNetworkResources,
      createSendResources: createPiSendResources<P>,
    },
  })
}

/** The clock in milliseconds; a clock that gives no moment ages no mark as live, and the request goes out as it is. */
export function millisOf(clock: Pick<ModelClock, 'now'>): () => number {
  return () => {
    try {
      return Date.parse(clock.now())
    } catch {
      return Number.NaN
    }
  }
}

function abandon<P>(network: ClosableNetwork, resources: PiSendResources<P> | undefined): void {
  const released = resources === undefined ? Promise.resolve() : resources.close()
  released.finally(() => network.close()).catch(() => undefined)
}

async function failureOf(closing: Promise<void>): Promise<readonly unknown[]> {
  const [settled] = await Promise.allSettled([closing])
  return settled?.status === 'rejected' ? [settled.reason] : []
}

function checkMaterialization<P>(config: LocalModelConfig<P>): void {
  const { materialization } = config
  if (
    !materialization ||
    !Number.isSafeInteger(materialization.maxRecords) ||
    materialization.maxRecords <= 0 ||
    materialization.maxRecords < config.maxRetainedAttempts ||
    typeof materialization.execution !== 'function'
  )
    throw new RangeError('materialization.maxRecords must cover maxRetainedAttempts')
}

const sendResourcesOf = <P, N extends ClosableNetwork>(
  factories: AssemblyFactories<P, N>,
  network: N,
  config: LocalModelConfig<P>,
): PiSendResources<P> =>
  factories.createSendResources({
    network,
    families: config.families,
    routes: config.routes,
    limits: config.transportLimits,
    now: millisOf(config.clock),
    materialization: config.materialization,
    ...(config.requestDisclosure === undefined
      ? {}
      : { requestDisclosure: config.requestDisclosure }),
    ...(config.onConnectRetry === undefined ? {} : { onConnectRetry: config.onConnectRetry }),
    ...(config.media === undefined ? {} : { media: config.media }),
    ...(config.products === undefined ? {} : { products: config.products }),
  })

function timerSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, stopped) => {
    const timer = setTimeout(done, ms)
    timer.unref()
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        stopped(new Error('stopped'))
      },
      { once: true },
    )
  })
}

const warmFirstOf = <P>(config: Pick<LocalModelConfig<P>, 'clock'>, given: { waitMs: number }) =>
  createWarmFirstGate({ limitMs: given.waitMs, now: millisOf(config.clock), sleep: timerSleep })

const sendBoundaryOf = <P>(config: LocalModelConfig<P>, resources: PiSendResources<P>) =>
  createModelSendBoundary<P>({
    commands: config.commands,
    coordinator: config.coordinator,
    credentials: config.credentials,
    resources,
    maxRetainedAttempts: config.maxRetainedAttempts,
    ...(config.beforeStart === undefined ? {} : { beforeStart: config.beforeStart }),
    ...(config.warmFirst === undefined ? {} : { warmFirst: warmFirstOf(config, config.warmFirst) }),
    ...(config.handshake === undefined ? {} : { handshake: config.handshake }),
    ...(config.handshakeWait === undefined ? {} : { handshakeWait: config.handshakeWait }),
  })

export function assembleOver<P, N extends ClosableNetwork>(
  input: Readonly<{ config: LocalModelConfig<P>; factories: AssemblyFactories<P, N> }>,
): LocalModel<P> {
  const { config, factories } = input
  checkMaterialization(config)
  const options = config.preparation
  if (typeof options !== 'object' || options === null)
    throw new RangeError('preparation must be an object')
  const leases = createModelPreparationResources<P>({
    commands: config.commands,
    bindings: chatBindingsOf(config.families),
    supplierOf: options.supplierOf,
    maxCitedCalls: options.maxCitedCalls,
    now: millisOf(config.clock),
  })
  const network = factories.createNetwork(config.network)
  let resources: PiSendResources<P> | undefined
  let send: ModelSendBoundary<P>
  try {
    resources = sendResourcesOf(factories, network, config)
    send = sendBoundaryOf(config, resources)
  } catch (error) {
    abandon(network, resources)
    throw error
  }
  const opened = resources
  let closing: Promise<void> | undefined
  const preparation: ModelPreparationResources<P> = {
    async acquire(acquireInput) {
      if (closing !== undefined) return { failure: ASSEMBLY_CLOSED }
      return leases.acquire(acquireInput)
    },
    async continued(asked) {
      return closing === undefined ? leases.continued(asked) : { failure: ASSEMBLY_CLOSED }
    },
  }
  async function closeAll(): Promise<void> {
    const failures = [...(await failureOf(opened.close())), ...(await failureOf(network.close()))]
    const [only, ...more] = failures
    if (more.length > 0)
      throw new AggregateError(
        failures,
        'model-host-local: the send resources and the network resources both failed to close',
      )
    if (failures.length > 0) throw only
  }
  return {
    send,
    materialization: opened.materialization,
    receive: opened.receive,
    preparation,
    close() {
      closing ??= closeAll()
      return closing
    },
  }
}
