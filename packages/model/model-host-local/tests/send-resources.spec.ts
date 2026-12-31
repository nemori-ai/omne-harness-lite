import { testExecutor } from './support/executor.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import type { SendResources } from '@omne-harness/model'
import {
  decodeDispatchId,
  decodeModelCallId,
  decodeModelInstanceId,
  type FixedModelRequest,
  type LlmModelRequest,
  type TransportFailure,
} from '@omne-harness/model-contract'
import {
  requestHead,
  requestRepresentation,
  type MaterializedTransport,
  type ModelMedia,
  type ModelMediaSource,
  type ModelProductStore,
  type SentFact,
  type SendDemand,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import {
  composeFamilies,
  createNetworkResources,
  type NetworkResources,
  type PiFamilyBinding,
  type PiTransport,
  type PiTransportConfig,
  type PiTransportLimits,
} from '@omne-harness/pi-ai-transport'
import { GATEWAY_END_MARKER } from '@omne-harness/pi-ai-transport/testing'
import { openAiTokenizerResources } from '@omne-harness/pi-ai-openai'
import {
  createPiSendResources,
  SendResourceDefect,
  type PiSendResourcesConfig,
} from '@omne-harness/model-host-local'
import { SendResourceDefect as ModuleDefect, sendResourcesOver } from '../src/send-resources.ts'
import { proofContext } from './support/proof-context.ts'
import { labFamilies, LAB_OPENAI_RESPONSES, readLabFixture } from './support/lab.ts'

const executor = await testExecutor([openAiTokenizerResources()])

const LIMITS = {
  connectTimeoutMs: 5_000,
  maxErrorBodyBytes: 4_096,
  json: {
    maxBytes: 1_048_576,
    maxDepth: 64,
    maxItems: 4_096,
    maxMembers: 1_024,
    maxStringLength: 1_048_576,
    maxNumberLength: 64,
  },
}
const ROUTES = {
  openrouter: {
    endpoints: {
      'chat-completions': {
        url: 'https://gateway.invalid/api/v1/chat/completions',
        endMarker: '[DONE]',
      },
      responses: { url: 'https://gateway.invalid/api/v1/responses', endMarker: '[DONE]' },
    },
    accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
    auth: { kind: 'bearer' as const, item: 'apiKey' },
  },
}

const secretsOf = (secret: string): ReadonlyMap<string, string> => new Map([['apiKey', secret]])

type Observed = {
  config: PiTransportConfig
  prepares: number
  reads: (ReadonlyMap<string, string> | undefined)[]
  closes: number
  preparedCloses: number
  looked?: Readonly<{ request: string; secrets: ReadonlyMap<string, string> | undefined }>
}

type Faults = {
  prepare?: TransportFailure
  materialize?: TransportFailure
  close?: { reason: unknown }
}

type StartPlan = (starting: Observed, transports: readonly Observed[]) => void

const NO_FACTS: AsyncIterable<TransportFact> = {
  [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }),
}

function observingFactory() {
  const transports: Observed[] = []
  let plan: StartPlan = () => {}
  let facts: AsyncIterable<SentFact> = NO_FACTS
  const faults = new Map<number, Faults>()
  function createTransport(config: PiTransportConfig): PiTransport {
    const observed: Observed = { config, prepares: 0, reads: [], closes: 0, preparedCloses: 0 }
    const fault = faults.get(transports.length) ?? {}
    transports.push(observed)
    return {
      lookupCost: (_supplier, { request }) => {
        observed.looked = { request, secrets: config.credential.read() }
        return Promise.resolve({ kind: 'missed' as const })
      },
      transport: {
        follow: async () => ({ kind: 'finished', facts }),
        async prepare(request) {
          observed.prepares += 1
          if (fault.prepare !== undefined) return { failure: fault.prepare }
          return {
            ok: {
              async materialize() {
                if (fault.materialize !== undefined) return { failure: fault.materialize }
                const materialized: MaterializedTransport = {
                  receipt: {
                    supplier: request.suppliers[0].adoption,
                    representation: requestRepresentation(request),
                    payloadDigest: 'a'.repeat(64),
                  },
                  start() {
                    observed.reads.push(config.credential.read())
                    plan(observed, transports)
                    return facts
                  },
                  close: async () => {},
                }
                return { ok: materialized }
              },
              close: async () => {
                observed.preparedCloses++
              },
            },
          }
        },
      },
      async close() {
        observed.closes++
        if (fault.close !== undefined) throw fault.close.reason
      },
    }
  }
  return {
    transports,
    fail(position: number, next: Faults) {
      faults.set(position, next)
    },
    acquired: () => transports.slice(1),
    onStart(next: StartPlan) {
      plan = next
    },
    yielding(list: readonly SentFact[]) {
      facts = {
        async *[Symbol.asyncIterator]() {
          yield* list
        },
      }
    },
    createTransport,
  }
}

const REQUEST = readLabFixture(LAB_OPENAI_RESPONSES).request

type Principal = Readonly<{ subject: string }>

const DEMAND: SendDemand<Principal> = demandOf(REQUEST)

function demandOf(request: LlmModelRequest): SendDemand<Principal> {
  const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
  const organization = organizationCodec.parse('org_abcdefghjkmnpqrstvwxyz2345')
  const call = decodeModelCallId('mcall_send-resources')
  const dispatch = decodeDispatchId('mdisp_send-resources')
  const instance = decodeModelInstanceId('minst_send-resources')
  if (
    !account.ok ||
    !organization.ok ||
    !('ok' in call) ||
    !('ok' in dispatch) ||
    !('ok' in instance)
  )
    throw new Error('fixture identity')
  const scope = tenant(organization.value, account.value)
  return {
    principal: { subject: 'test' },
    tenant: scope,
    call: call.ok,
    dispatch: dispatch.ok,
    execution: { tenant: scope, call: call.ok, instance: instance.ok, generation: '1' },
    request,
    supplier: request.suppliers[0],
    consumer: { owner: 'test-consumer', work: 'work', position: 'position', purpose: 'test' },
    initiator: { owner: 'test', subject: 'test', revision: '1' },
  }
}

async function materializedOf(
  resource: Awaited<ReturnType<typeof acquired>>,
): Promise<MaterializedTransport> {
  const prepared = await resource.transport.prepare(REQUEST, REQUEST.suppliers[0], {
    unaccepted: [],
  })
  if (!('ok' in prepared)) throw new Error(`prepare: ${JSON.stringify(prepared.failure)}`)
  const materialized = await prepared.ok.materialize(new AbortController().signal)
  if (!('ok' in materialized))
    throw new Error(`materialize: ${JSON.stringify(materialized.failure)}`)
  if (!('start' in materialized.ok)) throw new Error('materialize: a live binding')
  return materialized.ok
}

async function acquired(resources: SendResources<Principal>, demand = DEMAND) {
  const result = await resources.acquire(demand)
  if (!('ok' in result)) throw new Error(`acquire: ${JSON.stringify(result.failure)}`)
  return result.ok
}

let network: NetworkResources | undefined
afterEach(async () => {
  await network?.close()
  network = undefined
})

function observed(
  faults: readonly (readonly [number, Faults])[] = [],
  onConnectRetry?: PiSendResourcesConfig['onConnectRetry'],
  requestDisclosure?: (request: FixedModelRequest) => TransportFailure | null,
  media?: PiSendResourcesConfig<Principal>['media'],
  products?: PiSendResourcesConfig<Principal>['products'],
) {
  network = createNetworkResources({ maxConnections: 2, idleConnectionTimeoutMs: 1_000 })
  const factory = observingFactory()
  for (const [position, fault] of faults) factory.fail(position, fault)
  const resources = sendResourcesOver<Principal>({
    config: {
      now: () => Date.now(),
      network,
      families: composeFamilies<PiFamilyBinding>([]),
      routes: ROUTES,
      limits: LIMITS,
      materialization: { execution: () => ({ ok: DEMAND.initiator }) },
      ...(onConnectRetry === undefined ? {} : { onConnectRetry }),
      ...(requestDisclosure === undefined ? {} : { requestDisclosure }),
      ...(media === undefined ? {} : { media }),
      ...(products === undefined ? {} : { products }),
    },
    createTransport: factory.createTransport,
  })
  return { factory, resources }
}

describe('current disclosure policy of a send resource', () => {
  it('refuses the bound request before transport preparation and retains that refusal', async () => {
    const checked: FixedModelRequest[] = []
    const failure = { kind: 'denied', action: 'tool-result-disclosure' } as const
    const { factory, resources } = observed([], undefined, request => {
      checked.push(request)
      return failure
    })
    try {
      const resource = await acquired(resources)
      const first = await resource.transport.prepare(REQUEST, REQUEST.suppliers[0], {
        unaccepted: [],
      })
      expect(first).toEqual({ failure })
      expect(
        await resource.transport.prepare(REQUEST, REQUEST.suppliers[0], { unaccepted: [] }),
      ).toEqual(first)
      expect(checked).toEqual([REQUEST])
      expect(factory.acquired()[0]?.prepares).toBe(0)
    } finally {
      await resources.close()
    }
  })

  it('checks each new resource and leaves allowed fixed requests unchanged', async () => {
    const checked: FixedModelRequest[] = []
    const { factory, resources } = observed([], undefined, request => {
      checked.push(request)
      return null
    })
    try {
      const before = structuredClone(REQUEST)
      for (let index = 0; index < 2; index += 1) {
        const resource = await acquired(resources)
        expect(
          await resource.transport.prepare(REQUEST, REQUEST.suppliers[0], { unaccepted: [] }),
        ).toHaveProperty('ok')
      }
      expect(checked).toEqual([REQUEST, REQUEST])
      expect(REQUEST).toEqual(before)
      expect(factory.acquired().map(item => item.prepares)).toEqual([1, 1])
    } finally {
      await resources.close()
    }
  })
})

describe('the report of a connect retry', () => {
  const event = {
    kind: 'connect-retry',
    level: 'info',
    attempt: 2,
    delayMs: 1_000,
    reason: 'connect-timeout',
  } as const

  it('names the call and the dispatch of the send that retries, for every resource', async () => {
    const reports: unknown[] = []
    const { factory, resources } = observed([], report => reports.push(report))
    const otherDispatch = decodeDispatchId('mdisp_other-retry')
    if (!('ok' in otherDispatch)) throw new Error('fixture dispatch id')
    const other = { ...DEMAND, dispatch: otherDispatch.ok }
    await acquired(resources)
    await acquired(resources, other)
    const [first, second] = factory.acquired()
    first?.config.onConnectRetry?.(event)
    second?.config.onConnectRetry?.(event)
    expect(reports).toEqual([
      {
        call: DEMAND.call,
        dispatch: DEMAND.dispatch,
        attempt: 2,
        delayMs: 1_000,
        reason: 'connect-timeout',
      },
      {
        call: other.call,
        dispatch: other.dispatch,
        attempt: 2,
        delayMs: 1_000,
        reason: 'connect-timeout',
      },
    ])
    await resources.close()
  })

  it('is not given to the configuration probe, and without a report no transport has a hook', async () => {
    const withReport = observed([], () => undefined)
    expect(withReport.factory.transports[0]?.config.onConnectRetry).toBeUndefined()
    await withReport.resources.close()
    const without = observed()
    await acquired(without.resources)
    expect(without.factory.acquired()[0]?.config.onConnectRetry).toBeUndefined()
    await without.resources.close()
  })
})

describe('the media source of a resource', () => {
  const PICTURE = { storage: 's', key: 'k', mediaType: 'image/png', bytes: '3', digest: 'd' }
  const MEDIA_LIMITS = { mediaTypes: ['image/png'], maxBytes: 9, image: null }
  const READ: ModelMedia = {
    mediaType: 'image/png',
    bytes: new Uint8Array([1, 2, 3]),
    measurement: {
      reference: PICTURE,
      bytes: '3',
      mediaType: 'image/png',
      kind: 'image',
      widthPixels: '1',
      heightPixels: '1',
    },
  }
  type Opened = Parameters<ModelMediaSource<Principal>['open']>
  function sourceOf(seen: Opened[]): ModelMediaSource<Principal> {
    return {
      open: async (...opened) => {
        seen.push(opened)
        return { ok: READ }
      },
    }
  }
  const readOf = (transport: Observed | undefined) => {
    const read = transport?.config.media
    if (read === undefined) throw new Error('the transport of the resource reads no media')
    return read
  }

  it('reads with the access of its own send, and asks for the source at every read', async () => {
    const seen: Opened[] = []
    let current: ModelMediaSource<Principal> | null = sourceOf(seen)
    const { factory, resources } = observed([], undefined, undefined, () => current)
    const stranger = { ...DEMAND, principal: { subject: 'another' } }
    await acquired(resources)
    await acquired(resources, stranger)
    const [first, second] = factory.acquired()
    const signal = new AbortController().signal
    expect(await readOf(first)(PICTURE, MEDIA_LIMITS, signal)).toEqual({ ok: READ })
    await readOf(second)(PICTURE, MEDIA_LIMITS, signal)
    expect(seen).toEqual([
      [
        {
          principal: DEMAND.principal,
          tenant: DEMAND.tenant,
          reference: PICTURE,
          limits: MEDIA_LIMITS,
        },
        signal,
      ],
      [
        {
          principal: stranger.principal,
          tenant: DEMAND.tenant,
          reference: PICTURE,
          limits: MEDIA_LIMITS,
        },
        signal,
      ],
    ])
    current = null
    expect(await readOf(first)(PICTURE, MEDIA_LIMITS, signal)).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'media-source-absent' },
    })
    const later: Opened[] = []
    current = sourceOf(later)
    await readOf(first)(PICTURE, MEDIA_LIMITS, signal)
    expect([seen.length, later.length]).toEqual([2, 1])
  })

  it('is given to no transport that sends nothing, and to none when the assembly names no source', async () => {
    const withSource = observed([], undefined, undefined, () => null)
    await acquired(withSource.resources)
    await withSource.resources.lookupCost?.(
      { supplier: REQUEST.suppliers[0], request: 'request-1', job: null, secrets: secretsOf('s') },
      new AbortController().signal,
    )
    expect(withSource.factory.transports.map(each => each.config.media !== undefined)).toEqual([
      false,
      true,
      false,
    ])
    const without = observed()
    await acquired(without.resources)
    expect(without.factory.transports.map(each => each.config.media)).toEqual([
      undefined,
      undefined,
    ])
  })
})

describe('the credential slot', () => {
  it('holds the value only while start runs and is empty after it returns', async () => {
    const { factory, resources } = observed()
    const resource = await acquired(resources)
    const [transport] = factory.acquired()
    const materialized = await materializedOf(resource)
    expect(transport?.config.credential.read()).toBeUndefined()
    resource.startWithCredential(
      materialized,
      secretsOf('placeholder-a'),
      new AbortController().signal,
    )
    expect(transport?.reads).toEqual([secretsOf('placeholder-a')])
    expect(transport?.config.credential.read()).toBeUndefined()
    await resources.close()
  })

  it('is empty after a start that throws, and the throw reaches the caller', async () => {
    const { factory, resources } = observed()
    const resource = await acquired(resources)
    const materialized = await materializedOf(resource)
    const failure = new Error('start failed')
    factory.onStart(() => {
      throw failure
    })
    expect(() =>
      resource.startWithCredential(
        materialized,
        secretsOf('placeholder-a'),
        new AbortController().signal,
      ),
    ).toThrow(failure)
    const [transport] = factory.acquired()
    expect(transport?.reads).toEqual([secretsOf('placeholder-a')])
    expect(transport?.config.credential.read()).toBeUndefined()
    await resources.close()
  })

  it('of one resource is never seen by another resource', async () => {
    const { factory, resources } = observed()
    const first = await acquired(resources)
    const dispatch = decodeDispatchId('mdisp_other')
    if (!('ok' in dispatch)) throw new Error('fixture dispatch')
    const second = await acquired(resources, { ...DEMAND, dispatch: dispatch.ok })
    const firstMaterialized = await materializedOf(first)
    const secondMaterialized = await materializedOf(second)
    const seenByOthers: (ReadonlyMap<string, string> | undefined)[][] = []
    factory.onStart((starting, transports) => {
      const others = transports.slice(1).filter(other => other !== starting)
      seenByOthers.push(others.map(other => other.config.credential.read()))
    })
    first.startWithCredential(
      firstMaterialized,
      secretsOf('placeholder-a'),
      new AbortController().signal,
    )
    second.startWithCredential(
      secondMaterialized,
      secretsOf('placeholder-b'),
      new AbortController().signal,
    )
    const [firstTransport, secondTransport] = factory.acquired()
    expect(firstTransport?.reads).toEqual([secretsOf('placeholder-a')])
    expect(secondTransport?.reads).toEqual([secretsOf('placeholder-b')])
    expect(seenByOthers).toEqual([[undefined], [undefined]])
    expect(firstTransport?.config.credential).not.toBe(secondTransport?.config.credential)
    await resources.close()
  })
})

describe('the ownership of a materialized transport', () => {
  it('refuses a materialized transport of another resource and never fills either slot', async () => {
    const { factory, resources } = observed()
    const first = await acquired(resources)
    const second = await acquired(resources)
    const foreign = await materializedOf(first)
    const start = () =>
      second.startWithCredential(foreign, secretsOf('placeholder-b'), new AbortController().signal)
    expect(start).toThrow(ModuleDefect)
    expect(start).toThrow(
      expect.objectContaining({ name: 'SendResourceDefect', reason: 'foreign-materialization' }),
    )
    expect(start).toThrow(/foreign-materialization/u)
    expect(start).not.toThrow(/placeholder/)
    expect(factory.acquired().map(item => item.reads)).toEqual([[], []])
    await resources.close()
  })

  it('refuses a start after the release of the resource', async () => {
    const { factory, resources } = observed()
    const resource = await acquired(resources)
    const materialized = await materializedOf(resource)
    await resource.release()
    expect(() =>
      resource.startWithCredential(
        materialized,
        secretsOf('placeholder-a'),
        new AbortController().signal,
      ),
    ).toThrow(expect.objectContaining({ reason: 'resource-released' }))
    expect(factory.acquired()[0]?.reads).toEqual([])
    await resources.close()
  })

  it('refuses a pi materialized transport of another resource of the real pi transport', async () => {
    network = createNetworkResources({ maxConnections: 2, idleConnectionTimeoutMs: 1_000 })
    const families = labFamilies({
      executor,
      limits: {
        toolArguments: LIMITS.json,
      },
      margin: {
        percent: '10',
        source: {
          owner: 'model-host-local-tests',
          name: 'margin',
          revision: '1',
          digest: 'a'.repeat(64),
        },
      },
    })
    const resources = createPiSendResources<Principal>({
      now: () => Date.now(),
      network,
      families: composeFamilies(families),
      routes: {
        openrouter: {
          ...ROUTES.openrouter,
          endpoints: {
            'chat-completions': {
              url: ROUTES.openrouter.endpoints['chat-completions'].url,
              endMarker: GATEWAY_END_MARKER,
            },
            responses: {
              url: ROUTES.openrouter.endpoints.responses.url,
              endMarker: GATEWAY_END_MARKER,
            },
          },
        },
      },
      limits: LIMITS,
      materialization: { execution: () => ({ ok: DEMAND.initiator }) },
    })
    const first = await acquired(resources)
    const second = await acquired(resources)
    const foreign = await materializedOf(first)
    expect(() =>
      second.startWithCredential(foreign, secretsOf('placeholder-b'), new AbortController().signal),
    ).toThrow(SendResourceDefect)
    expect(() =>
      second.startWithCredential(foreign, secretsOf('placeholder-b'), new AbortController().signal),
    ).toThrow(expect.objectContaining({ reason: 'foreign-materialization' }))
    await resources.close()
  })
})

describe('the receive record of a resource', () => {
  const diagnostic: TransportFact = {
    kind: 'diagnostic',
    value: { kind: 'reasoning-disabled', reason: 'foreign-prefix' },
  }
  const failed: TransportFact = {
    kind: 'ended',
    termination: {
      kind: 'failed',
      fault: { cause: 'upstream-unavailable', diagnostic: 'http-503', upstreamStatus: '503' },
    },
  }
  const UNPROVEN = {
    failure: {
      kind: 'unavailable',
      dependency: 'model-receive-evidence',
      diagnostic: 'receive-window-unproven',
    },
  }
  const ask = (window: string, facts: readonly TransportFact[]) => ({
    tenant: DEMAND.tenant,
    call: DEMAND.call,
    execution: DEMAND.execution,
    consumer: DEMAND.consumer,
    request: requestHead(DEMAND.request),
    requestDigest: 'r'.repeat(64),
    dispatch: DEMAND.dispatch,
    window,
    facts,
    batchDigest: 'b'.repeat(64),
  })

  async function started(list: readonly TransportFact[]) {
    const { factory, resources } = observed()
    factory.yielding(list)
    const resource = await acquired(resources)
    const [transport] = factory.acquired()
    if (transport === undefined) throw new Error('no transport was built')
    const facts = resource.startWithCredential(
      await materializedOf(resource),
      secretsOf('placeholder-a'),
      new AbortController().signal,
    )
    return { resources, resource, transport, facts: facts[Symbol.asyncIterator]() }
  }

  it('proves a window of the facts the transport handed over while the body is unread', async () => {
    const { resources, facts } = await started([diagnostic])
    await facts.next()
    expect(resources.receive.prove(ask('w1', [diagnostic]))).toMatchObject({
      ok: { window: 'w1', paused: true, noPrefetch: true },
    })
    await resources.close()
  })

  it('proves nothing once the transport told that it reads the body, until it handed over the end', async () => {
    const { resources, transport, facts } = await started([diagnostic])
    transport.config.onResponseBody?.()
    await facts.next()
    expect(resources.receive.prove(ask('w1', [diagnostic]))).toEqual(UNPROVEN)
    await resources.close()
  })

  it('proves the end the transport handed over, and nothing after the resource was released', async () => {
    const { resources, resource, facts } = await started([failed])
    await facts.next()
    expect(resources.receive.prove(ask('w1', [failed]))).toMatchObject({ ok: { window: 'w1' } })
    await resource.release()
    expect(resources.receive.prove(ask('w2', []))).toEqual(UNPROVEN)
    await resources.close()
  })
})

describe('the products of a resource', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
  async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
    yield bytes
  }
  const product: SentFact = {
    kind: 'product',
    index: '0',
    output: 'image',
    mediaType: 'image/png',
    bytes: once(PNG),
  }
  const ended: TransportFact = { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }
  const REF = {
    storage: 'media',
    key: 'k1',
    mediaType: 'image/png',
    bytes: '4',
    digest: `sha256:${'c'.repeat(64)}`,
  }

  it('are kept in media for the consumer of the send, and what the record proves is the block, not the bytes', async () => {
    const kept: unknown[] = []
    const store: ModelProductStore<Principal> = {
      async store(input) {
        const chunks: Uint8Array[] = []
        for await (const chunk of input.bytes) chunks.push(chunk)
        kept.push({ ...input, bytes: new Uint8Array(Buffer.concat(chunks)) })
        return { ok: { ref: REF, facts: { kind: 'image', widthPixels: 1, heightPixels: 1 } } }
      },
    }
    const { factory, resources } = observed([], undefined, undefined, undefined, () => store)
    factory.yielding([product, ended])
    const resource = await acquired(resources)
    const handed: TransportFact[] = []
    for await (const fact of resource.startWithCredential(
      await materializedOf(resource),
      secretsOf('placeholder-a'),
      new AbortController().signal,
    ))
      handed.push(fact)
    expect(kept).toEqual([
      {
        principal: DEMAND.principal,
        tenant: DEMAND.tenant,
        call: DEMAND.call,
        holder: DEMAND.consumer,
        mediaType: 'image/png',
        bytes: PNG,
      },
    ])
    expect(handed.map(fact => fact.kind)).toEqual(['block-seal', 'ended'])
    expect(JSON.stringify(handed)).not.toContain('bytes":{')
    const proven = resources.receive.prove({
      tenant: DEMAND.tenant,
      call: DEMAND.call,
      execution: DEMAND.execution,
      consumer: DEMAND.consumer,
      request: requestHead(DEMAND.request),
      requestDigest: 'r'.repeat(64),
      dispatch: DEMAND.dispatch,
      window: 'w1',
      facts: handed,
      batchDigest: 'b'.repeat(64),
    })
    expect(proven).toMatchObject({ ok: { window: 'w1' } })
    await resources.close()
  })

  it('of a finished job are kept before it is said to be finished: one media cannot keep now is asked for again (#2023)', async () => {
    let down = true
    const store: ModelProductStore<Principal> = {
      store: async () =>
        down
          ? { failure: { kind: 'unavailable', diagnostic: 'media-down' } }
          : { ok: { ref: REF, facts: { kind: 'image', widthPixels: 1, heightPixels: 1 } } },
    }
    const { factory, resources } = observed([], undefined, undefined, undefined, () => store)
    factory.yielding([product, ended])
    const follow = () =>
      resources.follow?.(
        {
          supplier: DEMAND.supplier,
          job: { id: 'job-1', poll: 'https://up.invalid/1', result: null, cancel: null },
          secrets: secretsOf('placeholder-a'),
          demand: DEMAND,
        },
        new AbortController().signal,
      )
    expect(await follow()).toEqual({ kind: 'unkept', diagnostic: 'media-down' })
    down = false
    const answer = await follow()
    if (answer?.kind !== 'finished') throw new Error(`the job is ${String(answer?.kind)}`)
    const handed: TransportFact[] = []
    for await (const fact of answer.facts) handed.push(fact)
    expect(handed.map(fact => fact.kind)).toEqual(['block-seal', 'ended'])
    await resources.close()
  })

  it('end the send when the assembly gives no store', async () => {
    const { factory, resources } = observed()
    factory.yielding([product, ended])
    const resource = await acquired(resources)
    const handed: TransportFact[] = []
    for await (const fact of resource.startWithCredential(
      await materializedOf(resource),
      secretsOf('placeholder-a'),
      new AbortController().signal,
    ))
      handed.push(fact)
    expect(handed).toEqual([
      {
        kind: 'ended',
        termination: {
          kind: 'failed',
          fault: {
            cause: 'output-unavailable',
            diagnostic: 'product-store-absent',
            upstreamStatus: null,
            made: true,
          },
        },
      },
    ])
    await resources.close()
  })
})

describe('release and close', () => {
  it('closes the transport of a resource once, however often it is released', async () => {
    const { factory, resources } = observed()
    const resource = await acquired(resources)
    await Promise.all([resource.release(), resource.release()])
    await resource.release()
    expect(factory.acquired()[0]?.closes).toBe(1)
    await resources.close()
    expect(factory.acquired()[0]?.closes).toBe(1)
  })

  it('releases every open resource on close, then refuses new acquires', async () => {
    const { factory, resources } = observed()
    await acquired(resources)
    await acquired(resources)
    await Promise.all([resources.close(), resources.close()])
    expect(factory.transports.map(item => item.closes)).toEqual([1, 1, 1])
    expect(await resources.acquire(DEMAND)).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'pi-send-resources',
        diagnostic: 'send-resources-closed',
      },
    })
  })

  it('looks a cost up on a transport of its own that reads the secrets given, closes it, and refuses once closed', async () => {
    const { factory, resources } = observed()
    const secrets = new Map([['apiKey', 'lookup-secret']])
    const ask = () =>
      resources.lookupCost?.(
        { supplier: DEMAND.supplier, request: 'gen-1', job: null, secrets },
        new AbortController().signal,
      )
    expect(await ask()).toEqual({ kind: 'missed' })
    const [, lookup] = factory.transports
    expect(lookup?.looked).toEqual({ request: 'gen-1', secrets })
    expect(lookup?.closes).toBe(1)
    await resources.close()
    expect(await ask()).toEqual({ kind: 'unavailable', diagnostic: 'send-resources-closed' })
    expect(factory.transports).toHaveLength(2)
  })

  it('refuses a configuration that the transport refuses when it is built', () => {
    const shared = createNetworkResources({ maxConnections: 2, idleConnectionTimeoutMs: 1_000 })
    network = shared
    expect(() =>
      createPiSendResources({
        now: () => Date.now(),
        network: shared,
        families: composeFamilies([]),
        routes: {
          openrouter: {
            endpoints: { 'chat-completions': { url: 'http://gateway.invalid/', endMarker: null } },
            accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
            auth: { kind: 'bearer', item: 'apiKey' },
          },
        },
        limits: LIMITS,
        materialization: { execution: () => ({ ok: DEMAND.initiator }) },
      }),
    ).toThrow(RangeError)
  })
})

describe('the connect retry limits', () => {
  function resourcesWith(limits: PiTransportLimits) {
    const shared = createNetworkResources({ maxConnections: 2, idleConnectionTimeoutMs: 1_000 })
    network = shared
    return createPiSendResources({
      now: () => Date.now(),
      network: shared,
      families: composeFamilies([]),
      routes: ROUTES,
      limits,
      materialization: { execution: () => ({ ok: DEMAND.initiator }) },
    })
  }

  it('refuses an invalid retry backoff when the resources are built', () => {
    expect(() => resourcesWith({ ...LIMITS, connectRetry: { backoffMs: [0] } })).toThrow(RangeError)
  })
})

describe('the transport of a resource', () => {
  const failure: TransportFailure = {
    kind: 'unavailable',
    dependency: 'pi-ai-transport',
    diagnostic: 'fixture-down',
  }

  it('passes a failed prepare through unchanged', async () => {
    const { resources } = observed([[1, { prepare: failure }]])
    const resource = await acquired(resources)
    expect(
      await resource.transport.prepare(REQUEST, REQUEST.suppliers[0], { unaccepted: [] }),
    ).toEqual({ failure })
    await resources.close()
  })

  it('passes a failed materialize through unchanged', async () => {
    const { resources } = observed([[1, { materialize: failure }]])
    const resource = await acquired(resources)
    const prepared = await resource.transport.prepare(REQUEST, REQUEST.suppliers[0], {
      unaccepted: [],
    })
    if (!('ok' in prepared)) throw new Error('fixture prepare')
    expect(await prepared.ok.materialize(new AbortController().signal)).toEqual({ failure })
    await resources.close()
  })

  it('closes the prepared transport of the pi transport when its own is closed', async () => {
    const { factory, resources } = observed()
    const resource = await acquired(resources)
    const prepared = await resource.transport.prepare(REQUEST, REQUEST.suppliers[0], {
      unaccepted: [],
    })
    if (!('ok' in prepared)) throw new Error('fixture prepare')
    await prepared.ok.close()
    expect(factory.acquired()[0]?.preparedCloses).toBe(1)
    await resources.close()
  })
})

describe('close failures', () => {
  it('proves twice-cloned receipts only after a real materialization and revokes before failed close', async () => {
    const reason = new Error('close failed')
    const { resources } = observed([[1, { close: { reason } }]])
    const resource = await acquired(resources)
    const materialized = await materializedOf(resource)
    const proof = {
      ...proofContext(DEMAND),
      receipt: structuredClone(structuredClone(materialized.receipt)),
    }
    expect(resources.materialization.prove(proof)).toHaveProperty('ok.owner', 'model')
    expect(() =>
      resource.startWithCredential(
        { ...materialized },
        secretsOf('placeholder'),
        new AbortController().signal,
      ),
    ).toThrow(expect.objectContaining({ reason: 'foreign-materialization' }))
    expect(
      resources.materialization.prove({
        ...proof,
        receipt: { ...proof.receipt, payloadDigest: 'b'.repeat(64) },
      }),
    ).toEqual({ failure: { kind: 'invalid', field: 'receipt', reason: 'binding' } })
    const releasing = resource.release()
    expect(resources.materialization.prove(proof)).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-materialization',
        diagnostic: 'source-unavailable',
      },
    })
    await expect(releasing).rejects.toBe(reason)
    await resources.close()
  })

  it('shares materialize promises and results without creating a second product', async () => {
    const { resources } = observed()
    const resource = await acquired(resources)
    const prepared = await resource.transport.prepare(REQUEST, REQUEST.suppliers[0], {
      unaccepted: [],
    })
    if (!('ok' in prepared)) throw new Error('prepare')
    const first = prepared.ok.materialize(new AbortController().signal)
    const second = prepared.ok.materialize(new AbortController().signal)
    expect(second).toBe(first)
    expect(await first).toHaveProperty('ok.receipt')
    expect(await second).toBe(await first)
    expect(await prepared.ok.materialize(new AbortController().signal)).toBe(await first)
    await resources.close()
  })

  it('rejects a same-shaped external receipt without its own real source', async () => {
    const { resources } = observed()
    const proof = {
      ...proofContext(DEMAND),
      receipt: {
        supplier: DEMAND.supplier.adoption,
        representation: REQUEST.representation,
        payloadDigest: 'a'.repeat(64),
      },
    }
    expect(resources.materialization.prove(proof)).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-materialization',
        diagnostic: 'source-unavailable',
      },
    })
    await resources.close()
  })

  it('rejects close with the failure of a resource that close released', async () => {
    const reason = new Error('transport close failed')
    const { factory, resources } = observed([[1, { close: { reason } }]])
    await acquired(resources)
    await acquired(resources)
    await expect(resources.close()).rejects.toBe(reason)
    expect(factory.acquired().map(item => item.closes)).toEqual([1, 1])
  })

  it('does not report again the failed release of a resource that its caller released', async () => {
    const reason = new Error('transport close failed')
    const { factory, resources } = observed([[1, { close: { reason } }]])
    const resource = await acquired(resources)
    await expect(resource.release()).rejects.toBe(reason)
    await expect(resources.close()).resolves.toBeUndefined()
    expect(factory.acquired()[0]?.closes).toBe(1)
  })

  it('rejects close with the failure of the configuration probe', async () => {
    const reason = new Error('probe close failed')
    const { resources } = observed([[0, { close: { reason } }]])
    await expect(resources.close()).rejects.toBe(reason)
  })

  it('rejects close with an error when the probe close rejects without a reason', async () => {
    const { resources } = observed([[0, { close: { reason: undefined } }]])
    await expect(resources.close()).rejects.toThrow(/probe close failed/u)
  })
})
