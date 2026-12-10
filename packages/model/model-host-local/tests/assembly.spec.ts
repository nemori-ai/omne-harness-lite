import { describe, expect, it } from 'vitest'
import { createTestModelDependencies } from '@omne-harness/model/testing'
import type { ModelPreparationLease, ModelProfile } from '@omne-harness/model-contract'
import { composeFamilies, recordAdoption } from '@omne-harness/pi-ai-transport'
import {
  assembleLocalModel,
  type LocalModelConfig,
  type PiSendResources,
} from '@omne-harness/model-host-local'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import { decoded, FAMILIES } from './support/local-host.ts'
import { factorySupplier, officialProfile } from './support/profiles.ts'
import { LAB_OPENAI_OWNER, LAB_OPENAI_RESPONSES as RECORD, readLabFixture } from './support/lab.ts'
import { assembleOver, type AssemblyFactories } from '../src/assembly.ts'

type Principal = Readonly<{ subject: string }>

const ACCESS = (() => {
  const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
  const organization = organizationCodec.parse('org_abcdefghjkmnpqrstvwxyz2345')
  if (!account.ok || !organization.ok) throw new Error('fixture tenant')
  return { principal: { subject: 'tests' }, tenant: tenant(organization.value, account.value) }
})()

function openAiProfile(): ModelProfile<'llm'> {
  return officialProfile({
    supplier: recordAdoption(LAB_OPENAI_OWNER, RECORD),
    retryPolicy: { owner: 'tests', name: 'retry', revision: '1', digest: '0'.repeat(64) },
  })
}

async function measureOn(lease: ModelPreparationLease, profile: ModelProfile<'llm'>) {
  const { request } = readLabFixture(RECORD)
  const assembled = {
    system: request.system,
    messages: request.messages,
    tools: request.tools,
    toolChoice: request.toolChoice,
    parameters: request.parameters,
    representation: request.representation,
    source: request.source,
  }
  const [binding] = lease.bindings
  const planned = decoded(binding.rules.plan({ profile, supplier: binding.supplier, assembled }))
  return await binding.meter.measure({
    profile: profile.adoption,
    supplier: profile.definition.suppliers[0],
    context: profile.definition.context,
    limits: profile.definition.limits,
    assembled,
    parameters: planned.parameters,
    representation: planned.representation,
  })
}

function config(overrides: Partial<LocalModelConfig<Principal>> = {}): LocalModelConfig<Principal> {
  const memory = createTestModelDependencies<Principal>({
    start: '2026-10-23T00:00:00.000Z',
    maxWaiters: 1,
    maxQueued: 1,
    sends: [],
    owners: [],
    authority: {
      authorize: ({ action }) => ({ failure: { kind: 'denied', action } }),
      execution: () => ({ failure: { kind: 'denied', action: 'execution-channel' } }),
    },
    evidence: [],
    limits: {
      scanPageCalls: 1,
      resultPageParts: 1,
      resultPageTargetBytes: 1024,
      readIdleMs: 1000,
      unacknowledgedResults: 10,
    },
  })
  return {
    credentials: {
      layerOf: () => ({ failure: { kind: 'unavailable' } }),
      resolve: () => ({ failure: { kind: 'unavailable' } }),
    },
    commands: memory.dependencies.commands,
    coordinator: memory.controls.send.coordinator,
    clock: { now: () => new Date().toISOString() },
    families: composeFamilies([]),
    network: { maxConnections: 1, idleConnectionTimeoutMs: 1_000 },
    routes: {
      openrouter: {
        endpoints: {
          'chat-completions': {
            url: 'https://gateway.invalid/api/v1/chat/completions',
            endMarker: '[DONE]',
          },
        },
        accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
        auth: { kind: 'bearer', item: 'apiKey' },
      },
    },
    transportLimits: {
      connectTimeoutMs: null,
      maxErrorBodyBytes: 1_024,
      maxEventBytes: 1_024,
      json: {
        maxBytes: 1_024,
        maxDepth: 8,
        maxItems: 8,
        maxMembers: 8,
        maxStringLength: 1_024,
        maxNumberLength: 8,
      },
    },
    maxRetainedAttempts: 1,
    materialization: {
      maxRecords: 1,
      execution: () => ({ failure: { kind: 'denied', action: 'execution-channel' } }),
    },
    preparation: { maxCitedCalls: 4, supplierOf: factorySupplier() },
    ...overrides,
  }
}

describe('assembleLocalModel', () => {
  it('refuses a route that is not a plain https URL when it is built', () => {
    expect(() =>
      assembleLocalModel(
        config({
          routes: {
            openrouter: {
              endpoints: {
                'chat-completions': { url: 'http://gateway.invalid/', endMarker: null },
              },
              accounting: { place: 'openrouter', costUnit: 'openrouter-credit' },
              auth: { kind: 'bearer', item: 'apiKey' },
            },
          },
        }),
      ),
    ).toThrow(RangeError)
  })

  it('refuses a limit that the send boundary refuses when it is built', () => {
    expect(() => assembleLocalModel(config({ maxRetainedAttempts: 0 }))).toThrow(RangeError)
  })

  it('refuses a network configuration that the network refuses when it is built', () => {
    expect(() =>
      assembleLocalModel(
        config({ network: { maxConnections: 0, idleConnectionTimeoutMs: 1_000 } }),
      ),
    ).toThrow(RangeError)
  })

  it('refuses a preparation limit that the preparation resources refuse when it is built', () => {
    expect(() =>
      assembleLocalModel(
        config({ preparation: { maxCitedCalls: 0, supplierOf: factorySupplier() } }),
      ),
    ).toThrow(RangeError)
    for (const preparation of [Reflect.get({}, 'preparation'), JSON.parse('null')]) {
      const assemble = () => assembleLocalModel(config({ preparation }))
      expect(assemble).toThrow(RangeError)
      expect(assemble).toThrow(/preparation/u)
    }
  })

  it('takes the bindings of a preparation lease from the configured families', async () => {
    const asked: string[] = []
    const local = assembleLocalModel(
      config({
        preparation: {
          maxCitedCalls: 4,
          supplierOf: input => (asked.push(input.supplier.model), factorySupplier()(input)),
        },
      }),
    )
    const profile = openAiProfile()
    expect(await local.preparation.acquire({ ...ACCESS, profile })).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: profile.definition.suppliers[0].adoption.owner,
        diagnostic: 'adoption-not-installed',
      },
    })
    expect(asked).toEqual([RECORD.route.model])
    await local.close()
  })

  it('refuses a preparation lease after close starts, with the name of the assembly', async () => {
    const asked: string[] = []
    const local = assembleLocalModel(
      config({
        families: FAMILIES,
        preparation: {
          maxCitedCalls: 4,
          supplierOf: input => (asked.push(input.supplier.model), factorySupplier()(input)),
        },
      }),
    )
    const closed = local.close()
    const refused = await local.preparation.acquire({ ...ACCESS, profile: openAiProfile() })
    expect(refused).toEqual({
      failure: {
        kind: 'unavailable',
        dependency: 'model-host-local',
        diagnostic: 'assembly-closed',
      },
    })
    expect(asked).toEqual([])
    await closed
    expect(await local.preparation.acquire({ ...ACCESS, profile: openAiProfile() })).toEqual(
      refused,
    )
  })

  it('leaves a lease acquired before close usable: it still meters and releases', async () => {
    const local = assembleLocalModel(config({ families: FAMILIES }))
    const profile = openAiProfile()
    const lease = decoded(await local.preparation.acquire({ ...ACCESS, profile }))
    const before = await measureOn(lease, profile)
    expect('ok' in before).toBe(true)
    await local.close()
    expect(await measureOn(lease, profile)).toEqual(before)
    expect(await lease.release()).toEqual({})
  })

  it('closes once, however often close is called', async () => {
    const local = assembleLocalModel(config())
    const first = local.close()
    expect(local.close()).toBe(first)
    await expect(first).resolves.toBeUndefined()
  })
})

function observedFactories(
  failures: Readonly<{ network?: Error; resources?: Error; build?: Error }> = {},
) {
  const events: string[] = []
  type Network = Readonly<{ close(): Promise<void> }>
  const factories: AssemblyFactories<Principal, Network> = {
    createNetwork() {
      events.push('network')
      return {
        async close() {
          events.push('network-close')
          if (failures.network !== undefined) throw failures.network
        },
      }
    },
    createSendResources(): PiSendResources<Principal> {
      events.push('resources')
      if (failures.build !== undefined) throw failures.build
      return {
        materialization: {
          prove: () => ({
            failure: { kind: 'unavailable', dependency: 'tests', diagnostic: 'not-used' },
          }),
        },
        receive: {
          prove: () => ({
            failure: { kind: 'unavailable', dependency: 'tests', diagnostic: 'not-used' },
          }),
        },
        acquire: async () => ({
          failure: { kind: 'unavailable', dependency: 'tests', diagnostic: 'not-used' },
        }),
        async close() {
          events.push('resources-close')
          if (failures.resources !== undefined) throw failures.resources
        },
      }
    },
  }
  return { events, factories }
}

async function unhandledDuring(body: () => void): Promise<readonly unknown[]> {
  const seen: unknown[] = []
  const listener = (reason: unknown) => seen.push(reason)
  process.on('unhandledRejection', listener)
  try {
    body()
    for (let turn = 0; turn < 5; turn += 1) await new Promise(resolve => setImmediate(resolve))
  } finally {
    process.off('unhandledRejection', listener)
  }
  return seen
}

describe('the resources of the assembly', () => {
  it('rejects materialization capacity below retained attempts before opening the network', () => {
    const { events, factories } = observedFactories()
    expect(() => assembleOver({ config: config({ maxRetainedAttempts: 2 }), factories })).toThrow(
      /materialization/u,
    )
    expect(events).toEqual([])
  })

  it('exposes the evidence reader of the exact resources it assembled', async () => {
    const observed = observedFactories()
    let reader: PiSendResources<Principal>['materialization'] | undefined
    const local = assembleOver({
      config: config(),
      factories: {
        ...observed.factories,
        createSendResources(input) {
          const resources = observed.factories.createSendResources(input)
          reader = resources.materialization
          return resources
        },
      },
    })
    expect(local.materialization).toBe(reader)
    await local.close()
  })

  it('gives the transport the clock of Model, so that both tell the same time', async () => {
    const observed = observedFactories()
    let instant = '2026-12-09T00:00:00.000Z'
    let now: (() => number) | undefined
    const local = assembleOver({
      config: config({ clock: { now: () => instant } }),
      factories: {
        ...observed.factories,
        createSendResources(input) {
          now = input.now
          return observed.factories.createSendResources(input)
        },
      },
    })
    expect(now?.()).toBe(Date.parse('2026-12-09T00:00:00.000Z'))
    instant = '2026-12-09T01:00:00.000Z'
    expect(now?.()).toBe(Date.parse('2026-12-09T01:00:00.000Z'))
    await local.close()
  })

  it('gives no moment when the clock of Model throws: no mark is then taken as live', async () => {
    const observed = observedFactories()
    let now: (() => number) | undefined
    const refusing = () => {
      throw new TypeError('no reading')
    }
    const local = assembleOver({
      config: config({ clock: { now: refusing } }),
      factories: {
        ...observed.factories,
        createSendResources(input) {
          now = input.now
          return observed.factories.createSendResources(input)
        },
      },
    })
    expect(now?.()).toBeNaN()
    await local.close()
  })

  it('creates no network when the preparation configuration is refused', () => {
    const { events, factories } = observedFactories()
    expect(() =>
      assembleOver({
        config: config({ preparation: { maxCitedCalls: 0, supplierOf: factorySupplier() } }),
        factories,
      }),
    ).toThrow(RangeError)
    expect(events).toEqual([])
  })

  it('closes the network of a refused assembly and keeps a failed close out of the unhandled rejections', async () => {
    const refused = new RangeError('route refused')
    const { events, factories } = observedFactories({
      build: refused,
      network: new Error('network close failed'),
    })
    const unhandled = await unhandledDuring(() => {
      expect(() => assembleOver({ config: config(), factories })).toThrow(refused)
    })
    expect(events).toEqual(['network', 'resources', 'network-close'])
    expect(unhandled).toEqual([])
  })

  it('closes the built send resources and then the network when the send boundary refuses the configuration', async () => {
    const { events, factories } = observedFactories()
    expect(() => assembleOver({ config: config({ maxRetainedAttempts: 0 }), factories })).toThrow(
      RangeError,
    )
    for (let turn = 0; turn < 5; turn += 1) await new Promise(resolve => setImmediate(resolve))
    expect(events).toEqual(['network', 'resources', 'resources-close', 'network-close'])
  })

  it('runs both closes to the end and throws both failures as one AggregateError', async () => {
    const released = new Error('send resources close failed')
    const stopped = new Error('network close failed')
    const { events, factories } = observedFactories({ resources: released, network: stopped })
    const local = assembleOver({ config: config(), factories })
    const closing = local.close()
    await expect(closing).rejects.toBeInstanceOf(AggregateError)
    await closing.catch((error: unknown) => {
      expect(error).toBeInstanceOf(AggregateError)
      expect(Reflect.get(Object(error), 'errors')).toEqual([released, stopped])
    })
    expect(events).toEqual(['network', 'resources', 'resources-close', 'network-close'])
  })

  it('closes the network after a failed release of the send resources and rejects with that failure', async () => {
    const released = new Error('send resources close failed')
    const { events, factories } = observedFactories({ resources: released })
    const local = assembleOver({ config: config(), factories })
    await expect(local.close()).rejects.toBe(released)
    expect(events).toEqual(['network', 'resources', 'resources-close', 'network-close'])
  })
})
