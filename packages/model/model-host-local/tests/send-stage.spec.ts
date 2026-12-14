import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer, connect, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { accountCodec, organizationCodec, tenant, tenantEquals } from '@omne-harness/legal-identity'
import { createModelRuntime, type ModelConfiguration } from '@omne-harness/model'
import { createTestModelDependencies } from '@omne-harness/model/testing'
import {
  decodeModelCallId,
  decodeModelInstanceId,
  decodeDispatchId,
  decodeModelOperationId,
  type Adoption,
  type LlmModelRequest,
  type ModelFailure,
} from '@omne-harness/model-contract'
import {
  requestRepresentation,
  type CredentialPort,
  type JobAnswer,
  type ModelCommands,
  type ModelSendBoundary,
  type SendDemand,
  type SendResult,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import {
  ModelCommandsService,
  ModelCredentialService,
  ModelMediaSourceService,
  ModelSendBoundaryService,
} from '@omne-harness/model-cordis-contract/cordis'
import {
  createNetworkResources,
  type NetworkResources,
  type PiTransport,
  type PiTransportConfig,
} from '@omne-harness/pi-ai-transport'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createModelSendStagePlugin } from '../src/cordis.ts'
import { vaultCredentialPlugin } from './support/credentials.ts'
import { assembleOver, type AssemblyFactories } from '../src/assembly.ts'
import { sendStagePluginOver, type ModelSendStagePluginOptions } from '../src/plugins/send-stage.ts'
import { sendResourcesOver, type PiSendResources } from '../src/send-resources.ts'
import {
  createCertificate,
  startHttpsServer,
  type ReceivedRequest,
} from './support/https-server.ts'
import {
  decoded,
  FAMILIES,
  PLACEHOLDER,
  TRANSPORT_LIMITS,
  isGatewayPath,
  gatewayEndpoints,
} from './support/local-host.ts'
import { factorySupplier } from './support/profiles.ts'
import { firstRoundRequest, RECORD_CASE_NAMES, RECORD_CASES } from './support/recording-cases.ts'
import { onlyDispatch, openReplay, recordedRequest, replayLabel } from './support/replay.ts'

type Principal = Readonly<{ subject: string }>

const CONSUMER = 'local-model-consumer'
const TEST_ADOPTION: Adoption = {
  owner: 'model-host-local-tests',
  name: 'send-stage',
  revision: '1',
  digest: '0'.repeat(64),
}
const CONFIGURATION: ModelConfiguration = {
  outputBatchBytes: 16_384,
  outputBatchDelayMs: 100,
  observerBufferBytes: 4096,
  observerCheckIntervalMs: 25,
  resultPageTargetBytes: 1024,
  readIdleMs: 1000,
}

function tenantOf(suffix: string) {
  const account = accountCodec.parse(`acc_abcdefghjkmnpqrstvwxyz234${suffix}`)
  const organization = organizationCodec.parse(`org_abcdefghjkmnpqrstvwxyz234${suffix}`)
  if (!account.ok || !organization.ok) throw new Error('fixture tenant')
  return tenant(organization.value, account.value)
}

function sceneOf(request: LlmModelRequest, label: string) {
  const scope = tenantOf('5')
  const principal = Object.freeze({ subject: 'local-model-test' })
  const call = decoded(decodeModelCallId(`mcall_${label}`))
  const instance = decoded(decodeModelInstanceId(`minst_${label}`))
  const operation = (name: string) => decoded(decodeModelOperationId(`mop_${name}-${label}`))
  const evidence = (record: string) => ({
    owner: 'local-model-host',
    record,
    revision: '1',
    digest: '1'.repeat(64),
  })
  const unavailable = (): { failure: ModelFailure } => ({
    failure: { kind: 'unavailable', dependency: 'local-model-test', diagnostic: 'not-supplied' },
  })
  const memory = createTestModelDependencies<typeof principal>({
    start: '2026-10-23T00:00:00.000Z',
    maxWaiters: 32,
    maxQueued: 8,
    sends: [],
    owners: [{ consumerOwner: CONSUMER, work: { kind: 'exempt' }, evidence: TEST_ADOPTION }],
    limits: {
      scanPageCalls: 8,
      resultPageParts: 8,
      resultPageTargetBytes: 4096,
      readIdleMs: 1000,
      unacknowledgedResults: 10,
    },
    authority: {
      authorize: ({ access, action }) =>
        access.principal === principal && tenantEquals(access.tenant, scope)
          ? { ok: { owner: 'local-model-identity', subject: principal.subject, revision: '1' } }
          : { failure: { kind: 'denied', action } },
      execution: given =>
        given.instance === instance && tenantEquals(given.tenant, scope)
          ? { ok: { owner: 'local-model-host', subject: 'local-channel', revision: '1' } }
          : { failure: { kind: 'denied', action: 'execution-channel' } },
    },
    evidence: [
      {
        adoption: TEST_ADOPTION,
        continuity: given =>
          given.source.owner === 'local-model-host' && given.source.record === call
            ? { ok: given.source }
            : unavailable(),
        materialization: given => ({ ok: evidence(`${given.call}/${given.dispatch}`) }),
        receive: given => ({
          ok: {
            window: given.window,
            batchDigest: given.batchDigest,
            paused: true,
            noPrefetch: true,
          },
        }),
        lateFact: unavailable,
        retry: unavailable,
        handoff: unavailable,
      },
    ],
    sending: {
      maxRetainedAttempts: 1,
      credentials: {
        layerOf: () => ({ failure: { kind: 'unavailable' } }),
        resolve: () => ({ failure: { kind: 'unavailable' } }),
      },
      sources: request.suppliers.map(supplier => ({
        profile: request.profile,
        supplier: supplier.adoption,
        provider: supplier.provider,
        model: supplier.model,
        official: true,
        current: () => ({ ok: { authorized: true } }),
      })),
    },
  })
  return { scope, principal, call, instance, operation, evidence, memory }
}
type Scene = ReturnType<typeof sceneOf>

function commandsServiceOver(commands: ModelCommands<unknown>) {
  return class extends ModelCommandsService<unknown> {
    declare readonly admit: ModelCommands<unknown>['admit']
    declare readonly recall: ModelCommands<unknown>['recall']
    declare readonly scanPending: ModelCommands<unknown>['scanPending']
    declare readonly loadRecovery: ModelCommands<unknown>['loadRecovery']
    declare readonly loadControl: ModelCommands<unknown>['loadControl']
    declare readonly loadOrigin: ModelCommands<unknown>['loadOrigin']
    declare readonly loadRequest: ModelCommands<unknown>['loadRequest']
    declare readonly claim: ModelCommands<unknown>['claim']
    declare readonly prepareDispatch: ModelCommands<unknown>['prepareDispatch']
    declare readonly recordMaterialization: ModelCommands<unknown>['recordMaterialization']
    declare readonly recordSend: ModelCommands<unknown>['recordSend']
    declare readonly openReceiveWindow: ModelCommands<unknown>['openReceiveWindow']
    declare readonly preserve: ModelCommands<unknown>['preserve']
    declare readonly recordLateFact: ModelCommands<unknown>['recordLateFact']
    declare readonly prepareRetry: ModelCommands<unknown>['prepareRetry']
    declare readonly decideRetry: ModelCommands<unknown>['decideRetry']
    declare readonly settle: ModelCommands<unknown>['settle']
    declare readonly control: ModelCommands<unknown>['control']
    declare readonly recordPropagation: ModelCommands<unknown>['recordPropagation']
    declare readonly acquireRead: ModelCommands<unknown>['acquireRead']
    declare readonly nextRead: ModelCommands<unknown>['nextRead']
    declare readonly endRead: ModelCommands<unknown>['endRead']
    declare readonly handoff: ModelCommands<unknown>['handoff']
    declare readonly abandon: ModelCommands<unknown>['abandon']
    declare readonly confirmAccount: ModelCommands<unknown>['confirmAccount']
    declare readonly advanceCleanup: ModelCommands<unknown>['advanceCleanup']
    declare readonly keepWarm: ModelCommands<unknown>['keepWarm']
    declare readonly releaseWarmth: ModelCommands<unknown>['releaseWarmth']
    declare readonly endKeepAlive: ModelCommands<unknown>['endKeepAlive']
    declare readonly query: ModelCommands<unknown>['query']
    declare readonly dispatches: ModelCommands<unknown>['dispatches']
    constructor(ctx: Context) {
      super(ctx)
      Object.assign(this, commands)
    }
  }
}

const SECRETS: ReadonlyMap<string, string> = new Map([['apiKey', PLACEHOLDER]])

class SpyCredential extends ModelCredentialService {
  static resolves = 0
  readonly layerOf: CredentialPort['layerOf'] = () => ({ ok: { layer: 'official' } })
  readonly resolve: CredentialPort['resolve'] = () => {
    SpyCredential.resolves += 1
    return { ok: SECRETS }
  }
}

type Observed = { config: PiTransportConfig; reads: (ReadonlyMap<string, string> | undefined)[] }

const NO_FACTS: AsyncIterable<TransportFact> = {
  [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }),
}

function observing() {
  const transports: Observed[] = []
  const events: string[] = []
  let closeGate: Promise<void> = Promise.resolve()
  const networks: NetworkResources[] = []
  function createTransport(config: PiTransportConfig): PiTransport {
    const observed: Observed = { config, reads: [] }
    transports.push(observed)
    return {
      lookupCost: () => Promise.resolve({ kind: 'unsupported' as const }),
      transport: {
        async prepare(request, supplier) {
          return {
            ok: {
              async materialize() {
                return {
                  ok: {
                    receipt: {
                      supplier: supplier.adoption,
                      representation: requestRepresentation(request),
                      payloadDigest: 'a'.repeat(64),
                    },
                    start() {
                      observed.reads.push(config.credential.read())
                      return NO_FACTS
                    },
                    close: async () => {},
                  },
                }
              },
              close: async () => {},
            },
          }
        },
      },
      async close() {},
    }
  }
  const factories: AssemblyFactories<unknown, NetworkResources> = {
    createNetwork(config) {
      events.push('network')
      const network = createNetworkResources(config)
      networks.push(network)
      return network
    },
    createSendResources(config): PiSendResources<unknown> {
      events.push('resources')
      const resources = sendResourcesOver<unknown>({ config, createTransport })
      return {
        acquire: input => resources.acquire(input),
        materialization: resources.materialization,
        receive: resources.receive,
        async close() {
          events.push('resources-close')
          await closeGate
          await resources.close()
          events.push('resources-closed')
        },
      }
    },
  }
  return {
    factories,
    events,
    transports,
    acquired: () => transports.slice(1),
    hold() {
      const gate = Promise.withResolvers<void>()
      closeGate = gate.promise
      return gate.resolve
    },
    async dispose() {
      await Promise.all(networks.map(network => network.close()))
    },
  }
}

const ROUTES = {
  openrouter: {
    endpoints: {
      'chat-completions': {
        url: 'https://gateway.invalid/api/v1/chat/completions',
        endMarker: '[DONE]',
      },
    },
    accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
    auth: { kind: 'bearer' as const, item: 'apiKey' },
  },
}
const REQUEST = firstRoundRequest(RECORD_CASES['openai-reasoning'])

function optionsOf(scene: Scene, over: Partial<ModelSendStagePluginOptions> = {}) {
  return {
    families: FAMILIES,
    coordinator: scene.memory.controls.send.coordinator,
    clock: { now: () => new Date().toISOString() },
    network: { maxConnections: 2, idleConnectionTimeoutMs: 1_000 },
    routes: ROUTES,
    transportLimits: TRANSPORT_LIMITS,
    preparation: { maxCitedCalls: 8, supplierOf: factorySupplier<unknown>() },
    materialization: {
      maxRecords: 4,
      execution: () => ({ ok: { owner: 'host', subject: 'legacy-channel', revision: '1' } }),
    },
    ...over,
  } satisfies ModelSendStagePluginOptions
}

async function loadError(fiber: PromiseLike<unknown>): Promise<unknown> {
  try {
    await fiber
    return undefined
  } catch (error) {
    return error
  }
}

function runtimeOver(scene: Scene, send: ModelSendBoundary<Principal>) {
  const results: SendResult[] = []
  const facts: TransportFact[] = []
  const kept: ModelSendBoundary<Principal> = {
    async send(input, signal) {
      const result = await send.send(input, signal)
      results.push(result)
      if (result.kind !== 'started') return result
      const source = result.facts
      return {
        ...result,
        facts: {
          async *[Symbol.asyncIterator]() {
            for await (const fact of source) {
              facts.push(structuredClone(fact))
              yield fact
            }
          },
        },
      }
    },
  }
  const provider = createModelRuntime({ ...scene.memory.dependencies, send: kept }, CONFIGURATION)
  const access = { principal: scene.principal, tenant: scene.scope }
  return {
    provider,
    results,
    facts,
    async drive(request: LlmModelRequest) {
      decoded(
        await provider.runtime.calls.admit({
          ...access,
          call: scene.call,
          operation: scene.operation('admit'),
          request,
          consumer: {
            owner: CONSUMER,
            work: 'work',
            position: 'answer',
            purpose: 'local-model-test',
          },
        }),
      )
      return provider.driver.drive(
        {
          ...access,
          call: scene.call,
          instance: scene.instance,
          operation: scene.operation('claim'),
          continuity: scene.evidence(scene.call),
        },
        new AbortController().signal,
      )
    },
  }
}

async function treeOf(
  label: string,
  wrap: (commands: ModelCommands<unknown>) => ModelCommands<unknown> = commands => commands,
) {
  const scene = sceneOf(REQUEST, label)
  const watch = observing()
  const ctx = new Context()
  const Stage = stageOver(optionsOf(scene), watch.factories)
  await ctx.plugin(SpyCredential)
  const Commands = commandsServiceOver(wrap(scene.memory.dependencies.commands))
  await ctx.plugin(Commands)
  return { ctx, scene, watch, Stage }
}

const SETTINGS = { maxRetainedAttempts: 4 }

function stageOver(
  options: ModelSendStagePluginOptions,
  factories: AssemblyFactories<unknown, NetworkResources>,
) {
  return sendStagePluginOver({ options, assemble: config => assembleOver({ config, factories }) })
}

afterEach(() => {
  SpyCredential.resolves = 0
})

it('captures the private channel and installs its materialization and receive readers until the send stage exits', async () => {
  const scene = sceneOf(REQUEST, 'channel-install')
  const ctx = new Context()
  await ctx.plugin(SpyCredential)
  await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
  const events: string[] = []
  const commands = scene.memory.dependencies.commands
  const coordinator = scene.memory.controls.send.coordinator
  const qualifyExecution = vi.fn(() => ({
    ok: { owner: 'host', subject: 'private', revision: '1' },
  }))
  const executionChannel = vi.fn(() => ({
    ok: {
      commands,
      coordinator,
      qualifyExecution,
      prepare: vi.fn(),
      close: vi.fn(),
    },
  }))
  const reader = { prove: vi.fn() }
  const installMaterialization = vi.fn(given => {
    expect(given).toBe(reader)
    events.push('install')
    return () => {
      events.push('withdraw')
    }
  })
  const receive = { prove: vi.fn() }
  const installReceive = vi.fn(given => {
    expect(given).toBe(receive)
    events.push('install-receive')
    return () => {
      events.push('withdraw-receive')
    }
  })
  const Stage = sendStagePluginOver({
    options: optionsOf(scene, { executionChannel, installMaterialization, installReceive }),
    assemble: config => {
      expect(config.commands === commands).toBe(true)
      expect(config.coordinator).toBe(coordinator)
      expect(config.materialization.execution).toBe(qualifyExecution)
      return {
        send: { send: vi.fn() },
        preparation: { acquire: vi.fn(), continued: vi.fn() },
        materialization: reader,
        receive,
        close: async () => {
          events.push('close')
        },
      }
    },
  })
  const fiber = await ctx.plugin(Stage, SETTINGS)
  expect(executionChannel).toHaveBeenCalledTimes(1)
  expect(installMaterialization).toHaveBeenCalledTimes(1)
  await fiber.dispose()
  expect(installReceive).toHaveBeenCalledTimes(1)
  expect(events).toEqual(['install', 'install-receive', 'withdraw', 'withdraw-receive', 'close'])
})

async function stageWithReaders(
  label: string,
  installers: Pick<ModelSendStagePluginOptions, 'installMaterialization' | 'installReceive'>,
) {
  const scene = sceneOf(REQUEST, label)
  const ctx = new Context()
  await ctx.plugin(SpyCredential)
  await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
  const events: string[] = []
  const Stage = sendStagePluginOver({
    options: optionsOf(scene, installers),
    assemble: () => ({
      send: { send: vi.fn() },
      preparation: { acquire: vi.fn(), continued: vi.fn() },
      materialization: { prove: vi.fn() },
      receive: { prove: vi.fn() },
      close: async () => {
        events.push('close')
      },
    }),
  })
  return { ctx, Stage, events }
}

it('withdraws the materialization reader and closes the send path when the receive reader cannot be installed', async () => {
  const withdrawn: string[] = []
  const { ctx, Stage, events } = await stageWithReaders('install-fails', {
    installMaterialization: () => () => {
      withdrawn.push('materialization')
    },
    installReceive: () => {
      throw new Error('no place for the receive reader')
    },
  })
  const fiber = ctx.plugin(Stage, SETTINGS)
  await expect(
    (async () => {
      await fiber
    })(),
  ).rejects.toThrow('no place for the receive reader')
  expect(withdrawn).toEqual(['materialization'])
  await vi.waitFor(() => expect(events).toEqual(['close']))
})

it('a reader withdrawal that throws does not keep the other reader installed or the send path open', async () => {
  const withdrawn: string[] = []
  const { ctx, Stage, events } = await stageWithReaders('withdraw-fails', {
    installMaterialization: () => () => {
      throw new Error('the withdrawal failed')
    },
    installReceive: () => () => {
      withdrawn.push('receive')
    },
  })
  const fiber = await ctx.plugin(Stage, SETTINGS)
  await fiber.dispose()
  expect(withdrawn).toEqual(['receive'])
  expect(events).toEqual(['close'])
})

describe('the plugin and its dependencies', () => {
  it('forwards both port operations while held and makes them unavailable before close completes', async () => {
    const scene = sceneOf(REQUEST, 'held-port')
    const watch = observing()
    const ctx = new Context()
    const layerOf = vi.fn<CredentialPort['layerOf']>(() => ({ ok: { layer: 'official' } }))
    const resolve = vi.fn<CredentialPort['resolve']>(() => ({ ok: SECRETS }))
    class HeldCredential extends ModelCredentialService {
      readonly layerOf = layerOf
      readonly resolve = resolve
    }
    await ctx.plugin(HeldCredential)
    await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
    let port: CredentialPort | undefined
    const Stage = sendStagePluginOver({
      options: optionsOf(scene),
      assemble: config => {
        port = config.credentials
        return assembleOver({ config, factories: watch.factories })
      },
    })
    const fiber = await ctx.plugin(Stage, SETTINGS)
    const access = { tenant: tenantOf('5'), principal: null }
    const provider = REQUEST.suppliers[0].provider
    const query = { provider, official: true, access }
    const reference = {
      provider,
      layer: { layer: 'official' as const },
      purpose: 'model-send' as const,
      access,
    }
    expect(port?.layerOf(query)).toEqual({ ok: { layer: 'official' } })
    expect(port?.resolve(reference)).toEqual({ ok: SECRETS })
    expect(layerOf).toHaveBeenCalledWith(query)
    expect(resolve).toHaveBeenCalledWith(reference)
    const finish = watch.hold()
    const disposing = fiber.dispose()
    await vi.waitFor(() => expect(watch.events).toContain('resources-close'))
    expect(port?.layerOf(query)).toEqual({ failure: { kind: 'unavailable' } })
    expect(port?.resolve(reference)).toEqual({ failure: { kind: 'unavailable' } })
    expect(layerOf).toHaveBeenCalledTimes(1)
    expect(resolve).toHaveBeenCalledTimes(1)
    finish()
    await disposing
    await watch.dispose()
  })

  it('serves modelSendBoundary while it lives and withdraws it with the fiber', async () => {
    const { ctx, Stage, watch } = await treeOf('serve')
    const fiber = await ctx.plugin(Stage, SETTINGS)
    expect(ctx.modelSendBoundary).toBeInstanceOf(ModelSendBoundaryService)
    expect(
      Object.keys(ctx.modelSendBoundary).filter(key => key !== 'ctx' && key !== 'name'),
    ).toEqual(['send', 'lookupCost', 'follow', 'cancelJob'])
    expect(watch.events).toEqual(['network', 'resources'])

    await fiber.dispose()
    expect(ctx.modelSendBoundary).toBeUndefined()
    expect(watch.events).toEqual(['network', 'resources', 'resources-close', 'resources-closed'])
    await watch.dispose()
  })

  it('serves the job ports of the boundary it assembled, so a queued call is followed through the host', async () => {
    const scene = sceneOf(REQUEST, 'job-ports')
    const ctx = new Context()
    await ctx.plugin(SpyCredential)
    await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
    const ended: TransportFact = {
      kind: 'ended',
      termination: { kind: 'completed', reason: 'stop' },
    }
    const answer: JobAnswer<TransportFact> = {
      kind: 'finished',
      facts: (async function* () {
        yield ended
      })(),
    }
    const follow = vi.fn(async () => answer)
    const cancelJob = vi.fn(async () => 'requested' as const)
    const Stage = sendStagePluginOver({
      options: optionsOf(scene),
      assemble: () => ({
        send: { send: vi.fn(), follow, cancelJob },
        preparation: { acquire: vi.fn(), continued: vi.fn() },
        materialization: { prove: vi.fn() },
        receive: { prove: vi.fn() },
        close: async () => {},
      }),
    })
    await ctx.plugin(Stage, SETTINGS)
    const boundary = ctx.modelSendBoundary
    if (boundary === undefined) throw new Error('no send boundary')
    const signal = new AbortController().signal
    const scope = tenantOf('5')
    const call = decoded(decodeModelCallId('mcall_job-ports'))
    const asked: SendDemand<unknown> = {
      principal: { subject: 'local-model-test' },
      tenant: scope,
      call,
      execution: {
        tenant: scope,
        call,
        instance: decoded(decodeModelInstanceId('minst_job-ports')),
        generation: '1',
      },
      dispatch: decoded(decodeDispatchId('mdisp_job-ports')),
      request: REQUEST,
      supplier: REQUEST.suppliers[0],
      consumer: { owner: 'tests', work: 'work', position: '1', purpose: 'send' },
      initiator: { owner: 'tests', subject: 'actor', revision: '1' },
    }
    const followPort = boundary.follow
    const stopPort = boundary.cancelJob
    if (followPort === undefined || stopPort === undefined)
      throw new Error('the served boundary has no job ports')
    expect(await followPort(asked, signal)).toBe(answer)
    expect(follow).toHaveBeenCalledWith(asked, signal)
    expect(await stopPort(asked, signal)).toBe('requested')
    expect(cancelJob).toHaveBeenCalledWith(asked, signal)
  })

  it('waits for the credential service, and is unloaded with it', async () => {
    const scene = sceneOf(REQUEST, 'dependency')
    const watch = observing()
    const ctx = new Context()
    await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
    const Stage = stageOver(optionsOf(scene), watch.factories)
    const waiting = ctx.plugin(Stage, SETTINGS)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(ctx.modelSendBoundary).toBeUndefined()
    expect(watch.events).toEqual([])

    const credential = await ctx.plugin(SpyCredential)
    await waiting
    expect(ctx.modelSendBoundary).toBeInstanceOf(ModelSendBoundaryService)

    await credential.dispose()
    expect(ctx.modelSendBoundary).toBeUndefined()
    expect(watch.events).toContain('resources-closed')
    await watch.dispose()
  })

  it('waits for modelCommands, and loads nothing without it', async () => {
    const scene = sceneOf(REQUEST, 'commands')
    const watch = observing()
    const ctx = new Context()
    await ctx.plugin(SpyCredential)
    const Stage = stageOver(optionsOf(scene), watch.factories)
    const waiting = ctx.plugin(Stage, SETTINGS)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(ctx.modelSendBoundary).toBeUndefined()
    expect(watch.events).toEqual([])

    const commands = await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
    await waiting
    expect(ctx.modelSendBoundary).toBeInstanceOf(ModelSendBoundaryService)
    expect(watch.events).toEqual(['network', 'resources'])

    await commands.dispose()
    expect(ctx.modelSendBoundary).toBeUndefined()
    expect(watch.events).toContain('resources-closed')
    await watch.dispose()
  })

  it('reads media from the source in the tree at that moment, and loads without one', async () => {
    class Pictures extends ModelMediaSourceService {
      readonly open: ModelMediaSourceService['open'] = async () => ({
        failure: { kind: 'material-unavailable' },
      })
    }
    const scene = sceneOf(REQUEST, 'media-source')
    const watch = observing()
    const ctx = new Context()
    await ctx.plugin(SpyCredential)
    await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
    let current: (() => unknown) | undefined
    const Stage = sendStagePluginOver({
      options: optionsOf(scene),
      assemble: config => {
        current = config.media
        return assembleOver({ config, factories: watch.factories })
      },
    })
    await ctx.plugin(Stage, SETTINGS)
    expect(ctx.modelSendBoundary).toBeInstanceOf(ModelSendBoundaryService)
    expect(current?.()).toBeNull()
    const pictures = await ctx.plugin(Pictures)
    // A service is a proxy that refuses the properties a matcher probes, so it is compared here.
    expect(current?.() instanceof Pictures).toBe(true)
    await pictures.dispose()
    expect(current?.()).toBeNull()
    expect(ctx.modelSendBoundary).toBeInstanceOf(ModelSendBoundaryService)
    await watch.dispose()
  })

  it('fails to load for a retained-attempt bound that is not a positive integer, and builds nothing', async () => {
    const { ctx, Stage, watch } = await treeOf('settings')
    for (const bad of [undefined, 0, 1.5, -1, '4', Number.NaN]) {
      const invalid = { maxRetainedAttempts: bad } as unknown as typeof SETTINGS
      expect(await loadError(ctx.plugin(Stage, invalid)), String(bad)).toBeInstanceOf(Error)
      expect(ctx.modelSendBoundary, String(bad)).toBeUndefined()
    }
    expect(watch.events).toEqual([])
  })

  it('loads no send path when the assembly refuses its configuration, and leaves nothing open', async () => {
    const scene = sceneOf(REQUEST, 'refused')
    const watch = observing()
    const ctx = new Context()
    await ctx.plugin(SpyCredential)
    await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
    const refused = optionsOf(scene, {
      preparation: { maxCitedCalls: 0, supplierOf: factorySupplier<unknown>() },
    })
    const Stage = stageOver(refused, watch.factories)
    expect(await loadError(ctx.plugin(Stage, SETTINGS))).toBeInstanceOf(RangeError)
    expect(ctx.modelSendBoundary).toBeUndefined()
    expect(watch.events).toEqual([])
  })
})

describe('a send through the plugin', () => {
  it('fills the credential slot only while start runs, and the slot is empty after the plugin is gone', async () => {
    const { ctx, scene, watch, Stage } = await treeOf('slot')
    const fiber = await ctx.plugin(Stage, SETTINGS)
    const run = runtimeOver(scene, {
      send: (input, signal) => ctx.modelSendBoundary.send(input, signal),
    })
    await run.drive(REQUEST)
    expect(run.results).toEqual([expect.objectContaining({ kind: 'started' })])
    const [sent] = watch.acquired()
    expect(sent?.reads).toEqual([SECRETS])
    expect(sent?.config.credential.read()).toBeUndefined()
    expect(SpyCredential.resolves).toBe(1)

    await fiber.dispose()
    expect(sent?.config.credential.read()).toBeUndefined()
    expect(watch.acquired().every(item => item.config.credential.read() === undefined)).toBe(true)
    await watch.dispose()
  })

  it('after the plugin is gone, a held reference sends nothing: the new dispatch is not started', async () => {
    const { ctx, scene, watch, Stage } = await treeOf('after-exit')
    const fiber = await ctx.plugin(Stage, SETTINGS)
    const held = ctx.modelSendBoundary
    await fiber.dispose()
    const run = runtimeOver(scene, { send: (input, signal) => held.send(input, signal) })
    await run.drive(REQUEST)
    expect(run.results).toEqual([
      {
        kind: 'not-started',
        failure: {
          kind: 'unavailable',
          dependency: 'pi-send-resources',
          diagnostic: 'send-resources-closed',
        },
      },
    ])
    expect(watch.acquired()).toEqual([])
    expect(SpyCredential.resolves).toBe(0)
    await watch.dispose()
  })

  it('a send that is in flight at exit never starts, and never reads the credential after the exit', async () => {
    const entered = Promise.withResolvers<void>()
    const proceed = Promise.withResolvers<void>()
    const { ctx, scene, watch, Stage } = await treeOf('in-flight', commands => ({
      ...commands,
      async recordMaterialization(input) {
        entered.resolve()
        await proceed.promise
        return commands.recordMaterialization(input)
      },
    }))
    const fiber = await ctx.plugin(Stage, SETTINGS)
    const run = runtimeOver(scene, {
      send: (input, signal) => ctx.modelSendBoundary.send(input, signal),
    })
    const driving = run.drive(REQUEST)
    await entered.promise
    await fiber.dispose()
    proceed.resolve()
    await driving
    expect(run.results).toEqual([
      {
        kind: 'not-started',
        failure: {
          kind: 'unavailable',
          dependency: 'model-credential',
          diagnostic: 'credential-unavailable',
        },
      },
    ])
    expect(SpyCredential.resolves).toBe(0)
    expect(watch.acquired().flatMap(item => item.reads)).toEqual([])
    await watch.dispose()
  })

  it('a send that reaches its credential while the close still runs never reads it, and is not started', async () => {
    const entered = Promise.withResolvers<void>()
    const proceed = Promise.withResolvers<void>()
    const { ctx, scene, watch, Stage } = await treeOf('close-window', commands => ({
      ...commands,
      async recordMaterialization(input) {
        entered.resolve()
        await proceed.promise
        return commands.recordMaterialization(input)
      },
    }))
    const fiber = await ctx.plugin(Stage, SETTINGS)
    const run = runtimeOver(scene, {
      send: (input, signal) => ctx.modelSendBoundary.send(input, signal),
    })
    const driving = run.drive(REQUEST)
    await entered.promise
    const release = watch.hold()
    const disposing = fiber.dispose()
    await vi.waitFor(() => expect(watch.events.at(-1)).toBe('resources-close'))
    proceed.resolve()
    await driving
    release()
    await disposing
    expect(run.results.map(result => result.kind)).toEqual(['not-started'])
    expect(SpyCredential.resolves).toBe(0)
    expect(watch.acquired().flatMap(item => item.reads)).toEqual([])
    await watch.dispose()
  })

  it('a send path that fails to close does not fail the exit, and the warning names no cause', async () => {
    const { ctx, scene, watch } = await treeOf('close-fails')
    const warnings: string[] = []
    const errors: unknown[][] = []
    ctx.logger.exporter({
      colors: 0,
      levels: { default: 3 },
      export: message => {
        if (message.type === 'error') errors.push(message.args)
        if (message.type === 'warn') warnings.push(message.args.map(String).join(' '))
      },
    })
    const cause = 'ENOENT /home/me/secret/vault.json https://gateway.invalid/key-9f3'
    const failing: AssemblyFactories<unknown, NetworkResources> = {
      ...watch.factories,
      createSendResources(config) {
        const resources = watch.factories.createSendResources(config)
        return {
          acquire: input => resources.acquire(input),
          materialization: resources.materialization,
          receive: resources.receive,
          async close() {
            await resources.close()
            throw new Error(cause)
          },
        }
      },
    }
    const Stage = stageOver(optionsOf(scene), failing)
    const fiber = await ctx.plugin(Stage, SETTINGS)
    await fiber.dispose()
    expect(ctx.modelSendBoundary).toBeUndefined()
    expect(errors).toEqual([])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('model send stage')
    for (const secret of ['ENOENT', 'secret', 'vault.json', 'gateway.invalid', 'key-9f3']) {
      expect(warnings[0]).not.toContain(secret)
    }
    await watch.dispose()
  })

  it('makes the unload wait until the send path is closed', async () => {
    const { ctx, Stage, watch } = await treeOf('unload-wait')
    const fiber = await ctx.plugin(Stage, SETTINGS)
    const release = watch.hold()
    let disposed = false
    const disposing = fiber.dispose().then(() => {
      disposed = true
    })
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(watch.events.at(-1)).toBe('resources-close')
    expect(disposed).toBe(false)
    release()
    await disposing
    expect(watch.events.at(-1)).toBe('resources-closed')
    await watch.dispose()
  })
})

describe('the recordings through modelSendBoundary', () => {
  it.each(RECORD_CASE_NAMES)(
    '%s: the plugin boundary gives the same facts, dispatch and request as the assembled path',
    { tags: ['slow'] },
    async name => {
      const request = await recordedRequest(name)
      const label = replayLabel('stage', name)
      const direct = await openReplay({ request, name, label })
      try {
        expect(direct.driven).toEqual({ ok: undefined })
        const viaPlugin = await replayThroughPlugin(name, request, label)
        expect(viaPlugin.driven).toEqual({ ok: undefined })
        expect(viaPlugin.facts).toEqual(direct.local.facts)
        expect(viaPlugin.requests.map(wireOf)).toEqual(direct.requests.map(wireOf))
        expect(viaPlugin.requests).toHaveLength(1)
        expect(viaPlugin.requests[0]?.headers.authorization).toBe(`Bearer ${PLACEHOLDER}`)
        const record = await onlyDispatch(direct.local)
        expect(viaPlugin.record.terminal).toEqual(record.terminal)
        expect(viaPlugin.record.materialization?.receipt).toEqual(record.materialization?.receipt)
        expect(viaPlugin.record.account).toEqual(record.account)
        expect(JSON.stringify(viaPlugin.facts)).not.toContain(PLACEHOLDER)
      } finally {
        await direct.close()
      }
    },
  )
})

async function frontDroppingFirst(target: URL): Promise<{
  readonly url: URL
  readonly connections: () => number
  close(): Promise<void>
}> {
  let connections = 0
  const open = new Set<Socket>()
  const front: Server = createServer(client => {
    connections += 1
    open.add(client)
    client.once('close', () => open.delete(client))
    client.on('error', () => undefined)
    if (connections === 1) {
      client.destroy()
      return
    }
    const upstream = connect(Number(target.port), target.hostname)
    open.add(upstream)
    upstream.once('close', () => open.delete(upstream))
    upstream.on('error', () => client.destroy())
    client.pipe(upstream)
    upstream.pipe(client)
  })
  await new Promise<void>(resolve => front.listen(0, '127.0.0.1', resolve))
  const address = front.address()
  if (address === null || typeof address === 'string') throw new Error('no front address')
  return {
    url: new URL(`https://127.0.0.1:${address.port}/`),
    connections: () => connections,
    close: async () => {
      for (const socket of open) socket.destroy()
      await new Promise<void>(resolve => front.close(() => resolve()))
    },
  }
}

describe('a connect failure that the send retries, through the plugin', () => {
  it(
    'writes exactly one warn naming the call, the retry, the wait and the reason, and the call completes',
    { tags: ['slow'] },
    async () => {
      const name = 'openai-reasoning'
      const request = await recordedRequest(name)
      const label = replayLabel('retry', name)
      const recording = readFileSync(
        new URL(
          `../../pi-ai-transport/tests/fixtures/recordings/${name}/stream.sse`,
          import.meta.url,
        ),
      )
      const closers: (() => unknown)[] = []
      try {
        const vault = realpathSync(mkdtempSync(join(tmpdir(), 'model-host-local-retry-')))
        closers.push(() => rmSync(vault, { recursive: true, force: true }))
        const certificate = createCertificate()
        closers.push(() => certificate.dispose())
        const server = await startHttpsServer(certificate, (res, received) => {
          if (!isGatewayPath(received.path)) {
            res.writeHead(404).end()
            return
          }
          res.writeHead(200, { 'content-type': 'text/event-stream' })
          res.end(recording)
        })
        closers.push(() => server.close())
        const front = await frontDroppingFirst(server.url)
        closers.push(() => front.close())
        const scene = sceneOf(request, label)
        const ctx = new Context()
        const warnings: string[] = []
        ctx.logger.exporter({
          colors: 0,
          levels: { default: 3 },
          export: message => {
            if (message.type === 'warn') warnings.push(message.args.map(String).join(' '))
          },
        })
        await ctx.plugin(vaultCredentialPlugin(join(vault, `${label}.vault.json`), PLACEHOLDER))
        await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
        const Stage = createModelSendStagePlugin(
          optionsOf(scene, {
            network: {
              maxConnections: 2,
              idleConnectionTimeoutMs: 60_000,
              tls: { ca: certificate.cert },
            },
            routes: {
              openrouter: {
                endpoints: gatewayEndpoints(front.url),
                accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
                auth: { kind: 'bearer', item: 'apiKey' },
              },
            },
            transportLimits: { ...TRANSPORT_LIMITS, connectRetry: { backoffMs: [20, 40] } },
          }),
        )
        const fiber = await ctx.plugin(Stage, { maxRetainedAttempts: 4 })
        closers.push(() => fiber.dispose())
        const run = runtimeOver(scene, {
          send: (input, signal) => ctx.modelSendBoundary.send(input, signal),
        })
        const driven = await run.drive(request)

        expect(driven).toEqual({ ok: undefined })
        const records = decoded(
          await scene.memory.dependencies.commands.dispatches({
            principal: scene.principal,
            tenant: scene.scope,
            call: scene.call,
          }),
        )
        expect(records).toHaveLength(1)
        expect(records[0]?.terminal).toMatchObject({ kind: 'completed' })
        expect(front.connections()).toBe(2)
        expect(server.requests).toHaveLength(1)
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain(scene.call)
        expect(warnings[0]).toContain('retry 1')
        expect(warnings[0]).toContain('delay 20 ms')
        expect(warnings[0]).toMatch(/reason connect-(failed|timeout)/u)
        expect(warnings[0]).not.toContain(PLACEHOLDER)
        expect(warnings[0]).not.toContain('127.0.0.1')
      } finally {
        for (const closer of closers.toReversed()) await closer()
      }
    },
  )
})

function wireOf(received: ReceivedRequest) {
  const { host: _port, ...headers } = received.headers
  return { path: received.path, headers, body: received.body }
}

async function replayThroughPlugin(
  name: (typeof RECORD_CASE_NAMES)[number],
  request: LlmModelRequest,
  label: string,
) {
  const recording = readFileSync(
    new URL(`../../pi-ai-transport/tests/fixtures/recordings/${name}/stream.sse`, import.meta.url),
  )
  const closers: (() => unknown)[] = []
  try {
    const vault = realpathSync(mkdtempSync(join(tmpdir(), 'model-host-local-stage-')))
    closers.push(() => rmSync(vault, { recursive: true, force: true }))
    const certificate = createCertificate()
    closers.push(() => certificate.dispose())
    const server = await startHttpsServer(certificate, (res, received) => {
      if (!isGatewayPath(received.path)) {
        res.writeHead(404).end()
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(recording)
    })
    closers.push(() => server.close())
    const scene = sceneOf(request, label)
    const ctx = new Context()
    await ctx.plugin(vaultCredentialPlugin(join(vault, `${label}.vault.json`), PLACEHOLDER))
    await ctx.plugin(commandsServiceOver(scene.memory.dependencies.commands))
    const Stage = createModelSendStagePlugin(
      optionsOf(scene, {
        network: {
          maxConnections: 2,
          idleConnectionTimeoutMs: 60_000,
          tls: { ca: certificate.cert },
        },
        routes: {
          openrouter: {
            endpoints: gatewayEndpoints(server.url),
            accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
            auth: { kind: 'bearer', item: 'apiKey' },
          },
        },
      }),
    )
    const fiber = await ctx.plugin(Stage, { maxRetainedAttempts: 4 })
    closers.push(() => fiber.dispose())
    const run = runtimeOver(scene, {
      send: (input, signal) => ctx.modelSendBoundary.send(input, signal),
    })
    const driven = await run.drive(request)
    const records = decoded(
      await scene.memory.dependencies.commands.dispatches({
        principal: scene.principal,
        tenant: scene.scope,
        call: scene.call,
      }),
    )
    const [record, ...others] = records
    if (record === undefined || others.length > 0) throw new Error('not exactly one dispatch')
    return { driven, facts: run.facts, requests: server.requests, record }
  } finally {
    for (const closer of closers.toReversed()) await closer()
  }
}
