import { Context } from '@deepseek-ai/cordis'
import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import {
  createMemoryModelCommands,
  type MemoryModelCommandsOptions,
} from '@omne-harness/model/testing'
import {
  BYTES_PER_OUTPUT_TOKEN,
  decodeDispatchId,
  decodeModelCallId,
  decodeModelInstanceId,
  decodeModelOperationId,
  decodeRevision,
  type Adoption,
  type ProviderName,
  type AssembledModelInput,
  type LlmModelRequest,
  type ModelCallId,
  type ModelCountingBasis,
  type ModelProfile,
  type ModelPreparationLease,
  type RequestBudget,
} from '@omne-harness/model-contract'
import {
  judgeFixedModelRequest,
  type CalibratedInputMeter,
  type ModelCommands,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import {
  ModelCommandsService,
  ModelPreparationResourcesService,
} from '@omne-harness/model-cordis-contract/cordis'
import { modelPreparationResourcesConformance } from '@omne-harness/model-cordis-contract/testing'
import type { PreparationBinding } from '@omne-harness/model'
import { describe, expect, it } from 'vitest'
import { createModelRequestPreparationPlugin } from '../src/cordis.ts'
import { providerName } from './support/credentials.ts'

const ADOPTION: Adoption = { owner: 'o', name: 'n', revision: '1', digest: '0'.repeat(64) }
const EVIDENCE = { owner: 'host', record: 'r', revision: '1', digest: '1'.repeat(64) }

function unbox<T>(decoded: { ok: T } | { failure: unknown }): T {
  if ('ok' in decoded) return decoded.ok
  throw new Error(`fixture: ${JSON.stringify(decoded.failure)}`)
}

const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
const organization = organizationCodec.parse('org_abcdefghjkmnpqrstvwxyz2345')
if (!account.ok || !organization.ok) throw new Error('fixture identity')
const TENANT = tenant(organization.value, account.value)
const PRINCIPAL = Object.freeze({ subject: 'trusted' })
const principals = new WeakSet<object>([PRINCIPAL])
const callOf = (name: string): ModelCallId => unbox(decodeModelCallId(`mcall_${name}`))
const opOf = (name: string) => unbox(decodeModelOperationId(`mop_${name}`))

const SUPPLIER = {
  adoption: ADOPTION,
  provider: providerName('test.invalid'),
  model: 'test',
  credential: { layer: 'official' as const },
}
const PROFILE: ModelProfile<'llm'> = {
  identity: { kind: 'llm', scope: { kind: 'factory' }, route: 'test' },
  adoption: ADOPTION,
  revision: unbox(decodeRevision('1')),
  updatedAt: '2026-10-23T00:00:00Z',
  availability: 'active',
  definition: {
    kind: 'llm',
    suppliers: [{ adoption: ADOPTION, provider: providerName('test.invalid'), model: 'test' }],
    fallback: false,
    input: ['text'],
    output: ['text'],
    context: {
      window: { provided: '1000', upstream: [] },
      input: null,
      output: { provided: '100', upstream: [] },
      compactionTriggerPercent: '80',
    },
    limits: [],
    parameters: [],
    representation: ADOPTION,
    meter: ADOPTION,
    retryPolicy: ADOPTION,
  },
}
const REQUIRED = { modalities: ['text'] as ['text'], source: EVIDENCE }

const SHOWN = { toHuman: true, toModel: true }
const user = (id: string, text = 'hello') => ({
  id: `msg_${id.padEnd(22, '0')}`,
  role: 'user',
  blocks: [{ kind: 'text', id: `b-${id}`, visibility: SHOWN, text }],
})
function requestWith(messages: readonly unknown[]): LlmModelRequest {
  const judged = judgeFixedModelRequest({
    kind: 'llm',
    profile: ADOPTION,
    contextWindow: {
      tokens: PROFILE.definition.context.window.provided,
      output: PROFILE.definition.context.output.provided,
      compactionTriggerPercent: PROFILE.definition.context.compactionTriggerPercent,
    },
    suppliers: [SUPPLIER],
    fallback: false,
    retryPolicy: ADOPTION,
    parameters: [],
    system: [],
    messages,
    tools: [],
    toolChoice: 'none',
    declarations: [
      { produces: 'test.invalid/test', accepts: ['test.invalid/test'], foreignThinking: 'omit' },
    ],
    representation: ADOPTION,
    parameterAdoptions: [],
    source: ADOPTION,
  })
  return unbox(judged as { ok: LlmModelRequest } | { failure: unknown })
}
function assembledOf(fixed: LlmModelRequest): AssembledModelInput {
  return {
    followUp: 'expected',
    change: 'none',
    continues: null,
    system: fixed.system,
    messages: fixed.messages,
    tools: fixed.tools,
    toolChoice: fixed.toolChoice,
    parameters: fixed.parameters,
    representation: fixed.representation,
    source: fixed.source,
  }
}
const TWO = [user('u1'), user('u2')]
const THREE = [...TWO, user('u3')]

const BASIS: ModelCountingBasis = {
  supplier: SUPPLIER,
  meter: ADOPTION,
  tokenization: { kind: 'not-used', method: ADOPTION },
  prompt: { kind: 'provider-private', estimation: ADOPTION },
  projection: ADOPTION,
  mediaTransform: ADOPTION,
  replay: ADOPTION,
  evidence: ADOPTION,
}

function stubFamily() {
  const released = { count: 0 }
  const faults = { releaseRejects: false, planThrows: false }
  const meter: CalibratedInputMeter = {
    basis: BASIS,
    measure: async input => await meter.measureCalibrated(input, { anchor: null, outputs: [] }),
    measureCalibrated: async (_input, calibration) => {
      const budget: RequestBudget = {
        kind: 'complete',
        inputDigest: 'stub',
        checks: [],
        counting: [BASIS],
        ...(calibration.anchor === null ? {} : { calibration: { anchor: { kind: 'hit' } } }),
      }
      return { ok: budget }
    },
  }
  const counts = { plan: 0 }
  return {
    released,
    faults,
    counts,
    bindings: {
      async acquire(supplier: PreparationBinding['supplier']) {
        const binding: PreparationBinding = {
          supplier,
          rules: {
            parameters: () => {
              if (faults.planThrows) throw new Error('rule defect')
              return { ok: [] }
            },
            plan: ({ assembled }) => {
              counts.plan += 1
              if (faults.planThrows) throw new Error('rule defect')
              return {
                ok: {
                  parameters: [],
                  representation: {
                    kind: 'materialized',
                    adoption: ADOPTION,
                    tokenInput: { kind: 'null' },
                    media: [],
                    requestBytes: '0',
                    units: assembled.messages.map(message => message.id),
                  },
                },
              }
            },
          },
          meter,
          release: async () => {
            released.count += 1
            if (faults.releaseRejects) throw new Error('resource still held')
          },
        }
        return { ok: binding }
      },
    },
  }
}

const supplierOf = ({
  supplier,
}: {
  supplier: { adoption: Adoption; provider: ProviderName; model: string }
}) => ({
  ok: {
    adoption: supplier.adoption,
    provider: supplier.provider,
    model: supplier.model,
    credential: { layer: 'official' as const },
  },
})

function memoryCommands(): ModelCommands<unknown> {
  const options: MemoryModelCommandsOptions<unknown> = {
    owners: [{ consumerOwner: 'consumer', work: { kind: 'exempt' }, evidence: ADOPTION }],
    authority: {
      authorize: ({ access, action }) =>
        typeof access.principal === 'object' &&
        access.principal !== null &&
        principals.has(access.principal)
          ? { ok: { owner: 'identity', subject: 'trusted', revision: '1' } }
          : { failure: { kind: 'denied', action } },
      execution: () => ({ ok: { owner: 'host', subject: 'channel', revision: '1' } }),
    },
    evidence: [
      {
        adoption: ADOPTION,
        continuity: input =>
          input.source.owner === 'host' && input.source.record === input.call
            ? { ok: structuredClone(input.source) }
            : { failure: { kind: 'invalid', field: 'continuity', reason: 'untrusted' } },
        materialization: input => ({
          ok: { ...EVIDENCE, owner: 'materializer', record: `${input.call}/${input.dispatch}` },
        }),
        lateFact: input => ({ ok: input.source }),
        retry: input => ({ ok: input.source }),
        handoff: () => ({ ok: EVIDENCE }),
        receive: () => ({ failure: { kind: 'denied', action: 'receive' } }),
      },
    ],
    clock: { now: () => '2026-11-02T00:00:00.000Z' },
    limits: {
      scanPageCalls: 10,
      resultPageParts: 1,
      resultPageTargetBytes: 1024,
      readIdleMs: 1000,
      unacknowledgedResults: 10,
    },
  }
  return createMemoryModelCommands(options).commands
}

function counted(name: string, lexeme: string) {
  return { name, state: 'known' as const, lexeme, unit: 'token' as const }
}
const ACCOUNT_FACT: TransportFact = {
  kind: 'account',
  event: 'usage',
  value: {
    usage: [
      counted('input', '100'),
      counted('output', '18'),
      counted('cache-read', '20'),
      counted('cache-write', '3'),
      counted('reasoning', '11'),
    ],
    cost: [],
    trimmed: { state: 'unknown', unit: 'token' },
    place: 'test',
    duration: { state: 'unknown' },
    revision: '1',
  },
}

async function settleCall(
  commands: ModelCommands<unknown>,
  call: ModelCallId,
  request: LlmModelRequest,
) {
  const access = { principal: PRINCIPAL, tenant: TENANT, call }
  unbox(
    await commands.admit({
      ...access,
      operation: opOf(`admit-${call}`),
      request,
      consumer: { owner: 'consumer', work: 'work', position: 'position', purpose: 'test' },
    }),
  )
  const execution = unbox(
    await commands.claim({
      ...access,
      operation: opOf(`claim-${call}`),
      instance: unbox(decodeModelInstanceId('minst_one')),
      continuity: { ...EVIDENCE, record: call },
    }),
  )
  let serial = 0
  const write = async () => ({
    ...execution,
    operation: opOf(`write-${call}-${++serial}`),
    expected: unbox(await commands.loadRecovery(access)).state.revision,
  })
  const dispatch = unbox(decodeDispatchId(`mdisp_${call.slice('mcall_'.length)}`))
  unbox(
    await commands.prepareDispatch({
      ...(await write()),
      dispatch,
      supplier: request.suppliers[0],
      policyDecision: null,
    }),
  )
  unbox(
    await commands.recordMaterialization({
      ...(await write()),
      dispatch,
      receipt: {
        supplier: ADOPTION,
        representation: request.representation,
        payloadDigest: 'a'.repeat(64),
      },
      window: 'w',
    }),
  )
  unbox(await commands.recordSend({ ...(await write()), dispatch, state: 'started' }))
  const sealed = requestWith([user('reply', 'answer')]).messages[0]?.blocks[0]
  if (sealed?.kind !== 'text') throw new Error('fixture block')
  const facts: TransportFact[] = [
    { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
    { kind: 'block-delta', index: '0', delta: 'answer' },
    { kind: 'block-seal', index: '0', block: sealed },
    ACCOUNT_FACT,
    { kind: 'ended', termination: { kind: 'completed', reason: 'stop' } },
  ]
  unbox(await commands.preserve({ ...(await write()), dispatch, window: 'w', facts }))
  unbox(
    await commands.settle({
      ...(await write()),
      termination: { kind: 'completed', reason: 'stop' },
    }),
  )
}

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

const CONFIG = { maxCitedCalls: 4 }

async function loaded(
  commands: ModelCommands<unknown> = memoryCommands(),
  replyCapacityBytes?: number,
) {
  const family = stubFamily()
  const { plugin, resources } = createModelRequestPreparationPlugin({
    bindings: family.bindings,
    supplierOf,
    ...(replyCapacityBytes === undefined ? {} : { replyCapacityBytes }),
  })
  const ctx = new Context()
  const commandsFiber = await ctx.plugin(commandsServiceOver(commands))
  const fiber = await ctx.plugin(plugin, CONFIG)
  return { ctx, fiber, commandsFiber, plugin, resources, family, commands }
}

const access = { principal: PRINCIPAL, tenant: TENANT }

async function measure(lease: ModelPreparationLease, request: LlmModelRequest) {
  const [binding] = lease.bindings
  const assembled = assembledOf(request)
  const planned = binding.rules.plan({ profile: PROFILE, supplier: binding.supplier, assembled })
  if (!('ok' in planned)) throw new Error('plan')
  return await binding.meter.measure({
    profile: ADOPTION,
    supplier: PROFILE.definition.suppliers[0],
    context: PROFILE.definition.context,
    limits: [],
    assembled,
    parameters: planned.ok.parameters,
    representation: planned.ok.representation,
  })
}

function anchorOf(measured: Awaited<ReturnType<typeof measure>>) {
  if (!('ok' in measured)) throw new Error('measure')
  return measured.ok.calibration?.anchor
}

it('serves modelRequestPreparation with no runtime and no network, and forms the request from the assembled input', async () => {
  const { ctx } = await loaded()
  expect(ctx.modelRuntime).toBeUndefined()
  const fixed = requestWith(TWO)

  const prepared = await ctx.modelRequestPreparation.prepare({
    ...access,
    profile: PROFILE,
    required: REQUIRED,
    assembled: assembledOf(fixed),
  })
  expect(prepared).toEqual({ ok: { ...fixed, chain: { followUp: 'expected', change: 'none' } } })
})

it('forms the request from the parameters of the rules, without projecting the messages', async () => {
  const { ctx, family } = await loaded()
  const fixed = requestWith(THREE)
  const prepared = await ctx.modelRequestPreparation.prepare({
    ...access,
    profile: PROFILE,
    required: REQUIRED,
    assembled: assembledOf(fixed),
  })
  expect(prepared).toEqual({ ok: { ...fixed, chain: { followUp: 'expected', change: 'none' } } })
  expect(family.counts.plan).toBe(0)
})

describe('a request that carries no output limit', () => {
  const parametersWith = async (
    capacity: number | undefined,
    given: LlmModelRequest['parameters'],
  ) => {
    const { ctx } = await loaded(memoryCommands(), capacity)
    const fixed = requestWith(TWO)
    const prepared = await ctx.modelRequestPreparation.prepare({
      ...access,
      profile: PROFILE,
      required: REQUIRED,
      assembled: { ...assembledOf(fixed), parameters: given },
    })
    if (!('ok' in prepared)) throw new Error(`prepare: ${JSON.stringify(prepared)}`)
    return prepared.ok.parameters
  }
  const limit = (value: string) => ({ kind: 'max-output-tokens', value }) as const

  it('is sent without one while the reply its profile allows fits the reply capacity of the assembly', async () => {
    expect(PROFILE.definition.context.output.provided).toBe('100')
    expect(await parametersWith(undefined, [])).toEqual([])
    expect(await parametersWith(100 * BYTES_PER_OUTPUT_TOKEN, [])).toEqual([])
  })

  it('is given the capacity as a number of tokens when the reply its profile allows is above it', async () => {
    expect(await parametersWith(100 * BYTES_PER_OUTPUT_TOKEN - 1, [])).toEqual([limit('99')])
    expect(await parametersWith(50 * BYTES_PER_OUTPUT_TOKEN, [])).toEqual([limit('50')])
  })

  it('keeps the output limit it was given', async () => {
    expect(await parametersWith(50 * BYTES_PER_OUTPUT_TOKEN, [limit('80')])).toEqual([limit('80')])
  })
})

it('refuses a profile that cannot serve the input before it takes a lease', async () => {
  const { ctx, family } = await loaded()
  const base = { ...access, required: REQUIRED, assembled: assembledOf(requestWith(TWO)) }
  const withdrawn = { ...PROFILE, availability: 'withdrawn' as const }
  expect(await ctx.modelRequestPreparation.prepare({ ...base, profile: withdrawn })).toEqual({
    failure: { kind: 'invalid', field: 'profile', reason: 'withdrawn' },
  })
  const foreign = {
    ...PROFILE,
    identity: {
      scope: { kind: 'tenant' as const, tenant: { ...TENANT } },
      kind: 'llm' as const,
      route: 'x',
    },
  }
  expect(await ctx.modelRequestPreparation.prepare({ ...base, profile: foreign })).toMatchObject({
    failure: { kind: 'denied' },
  })
  expect(
    await ctx.modelRequestPreparation.prepare({
      ...base,
      profile: PROFILE,
      required: { ...REQUIRED, modalities: ['image'] },
    }),
  ).toMatchObject({ failure: { kind: 'invalid', field: 'required.modalities' } })
  expect(family.released.count).toBe(0)
})

it('gives back the lease that prepare took, so no binding stays open after a prepare', async () => {
  const { ctx, family } = await loaded()
  await ctx.modelRequestPreparation.prepare({
    ...access,
    profile: PROFILE,
    required: REQUIRED,
    assembled: assembledOf(requestWith(TWO)),
  })
  expect(family.released.count).toBe(1)
})

it('leaves an admitted call queryable when the plugin is unloaded, and prepare answers unavailable through an old reference', async () => {
  const commands = memoryCommands()
  const { ctx, fiber } = await loaded(commands)
  const call = callOf('x')
  await settleCall(commands, call, requestWith(TWO))
  const old = ctx.modelRequestPreparation

  await fiber.dispose()
  expect(ctx.modelRequestPreparation).toBeUndefined()
  const lookup = await commands.dispatches({ ...access, call })
  expect('ok' in lookup && lookup.ok.length).toBe(1)
  expect(
    await old.prepare({
      ...access,
      profile: PROFILE,
      required: REQUIRED,
      assembled: assembledOf(requestWith(TWO)),
    }),
  ).toMatchObject({ failure: { kind: 'unavailable', diagnostic: 'preparation-plugin-unloaded' } })
})

it('rejects a missing or out-of-range maxCitedCalls and loads nothing', async () => {
  for (const config of [undefined, { maxCitedCalls: 0 }, { maxCitedCalls: 1.5 }, {}]) {
    const family = stubFamily()
    const { plugin } = createModelRequestPreparationPlugin({
      bindings: family.bindings,
      supplierOf,
    })
    const ctx = new Context()
    await ctx.plugin(commandsServiceOver(memoryCommands()))
    const fiber = ctx.plugin(plugin, config as typeof CONFIG)
    await expect(Promise.resolve(fiber).then(() => 'loaded')).rejects.toBeInstanceOf(Error)
    expect(ctx.modelRequestPreparation).toBeUndefined()
  }
})

it('a second-round lease on the same commands reads the first round, and one on other commands does not', async () => {
  const commands = memoryCommands()
  await settleCall(commands, callOf('x'), requestWith(TWO))

  const shared = await loaded(commands)
  const sharedLease = unbox(
    await shared.resources.acquire({
      ...access,
      profile: PROFILE,
      lineage: { continues: callOf('x') },
    }),
  )
  expect(anchorOf(await measure(sharedLease, requestWith(THREE)))).toEqual({ kind: 'hit' })
  await sharedLease.release()

  const other = await loaded(memoryCommands())
  const otherLease = unbox(
    await other.resources.acquire({
      ...access,
      profile: PROFILE,
      lineage: { continues: callOf('x') },
    }),
  )
  expect(anchorOf(await measure(otherLease, requestWith(THREE)))).toEqual({
    kind: 'miss',
    reason: 'call-unreadable',
  })
  await otherLease.release()
})

it('refuses a new lease once the plugin is unloaded, while a lease taken before keeps working until it is released', async () => {
  const commands = memoryCommands()
  await settleCall(commands, callOf('x'), requestWith(TWO))
  const { fiber, resources, family } = await loaded(commands)
  const lease = unbox(
    await resources.acquire({ ...access, profile: PROFILE, lineage: { continues: callOf('x') } }),
  )

  await fiber.dispose()
  expect(await resources.acquire({ ...access, profile: PROFILE })).toEqual({
    failure: {
      kind: 'unavailable',
      dependency: 'model-request-preparation',
      diagnostic: 'preparation-plugin-unloaded',
    },
  })
  expect(anchorOf(await measure(lease, requestWith(THREE)))).toEqual({ kind: 'hit' })
  expect(family.released.count).toBe(0)

  expect(await lease.release()).toEqual({})
  expect(await lease.release()).toEqual({})
  expect(family.released.count).toBe(1)
  const after = await measure(lease, requestWith(THREE))
  expect(after).toMatchObject({
    failure: { kind: 'unavailable', diagnostic: 'preparation-lease-released' },
  })
})

it('the leases are given again once the plugin is loaded again, over the commands of the new load', async () => {
  const { fiber, resources, ctx, plugin } = await loaded()
  await fiber.dispose()
  expect('failure' in (await resources.acquire({ ...access, profile: PROFILE }))).toBe(true)

  await ctx.plugin(plugin, CONFIG)
  const lease = await resources.acquire({ ...access, profile: PROFILE })
  expect('ok' in lease).toBe(true)
  if ('ok' in lease) await lease.ok.release()
})

it('a lease taken before the commands were replaced keeps the facts it read, and a new lease reads the successor', async () => {
  const first = memoryCommands()
  await settleCall(first, callOf('x'), requestWith(TWO))
  const { ctx, resources, commandsFiber } = await loaded(first)
  const old = unbox(
    await resources.acquire({ ...access, profile: PROFILE, lineage: { continues: callOf('x') } }),
  )

  await commandsFiber.dispose()
  await ctx.plugin(commandsServiceOver(memoryCommands()))
  await new Promise(resolve => setTimeout(resolve, 20))

  expect(anchorOf(await measure(old, requestWith(THREE)))).toEqual({ kind: 'hit' })
  const fresh = unbox(
    await resources.acquire({ ...access, profile: PROFILE, lineage: { continues: callOf('x') } }),
  )
  expect(anchorOf(await measure(fresh, requestWith(THREE)))).toEqual({
    kind: 'miss',
    reason: 'call-unreadable',
  })
  await old.release()
  await fresh.release()
})

it('with the commands lost, the preparation service is gone and the lease source refuses instead of reading nothing', async () => {
  const { ctx, resources, commandsFiber } = await loaded()
  await commandsFiber.dispose()
  await new Promise(resolve => setTimeout(resolve, 20))

  expect(ctx.modelRequestPreparation).toBeUndefined()
  expect(await resources.acquire({ ...access, profile: PROFILE })).toMatchObject({
    failure: { kind: 'unavailable', diagnostic: 'preparation-plugin-unloaded' },
  })
})

it('fails the prepare when the lease cannot be given back: the provider still owes the resource', async () => {
  const { ctx, family } = await loaded()
  family.faults.releaseRejects = true
  const answer = await ctx.modelRequestPreparation.prepare({
    ...access,
    profile: PROFILE,
    required: REQUIRED,
    assembled: assembledOf(requestWith(TWO)),
  })
  expect(answer).toMatchObject({ failure: { kind: 'unavailable', diagnostic: 'release-failed' } })
  expect(family.released.count).toBe(1)
})

it('gives the lease back before a throwing rule surfaces, and the throw is not hidden', async () => {
  const { ctx, family } = await loaded()
  family.faults.planThrows = true
  await expect(
    ctx.modelRequestPreparation.prepare({
      ...access,
      profile: PROFILE,
      required: REQUIRED,
      assembled: assembledOf(requestWith(TWO)),
    }),
  ).rejects.toThrow('rule defect')
  expect(family.released.count).toBe(1)
})

it('keeps the leases of a successor that loaded first when the earlier load is unloaded', async () => {
  const commands = memoryCommands()
  const family = stubFamily()
  const { plugin, resources } = createModelRequestPreparationPlugin({
    bindings: family.bindings,
    supplierOf,
  })
  const earlier = new Context()
  await earlier.plugin(commandsServiceOver(commands))
  const earlierFiber = await earlier.plugin(plugin, CONFIG)
  const successor = new Context()
  await successor.plugin(commandsServiceOver(commands))
  await successor.plugin(plugin, CONFIG)

  await earlierFiber.dispose()
  const lease = await resources.acquire({ ...access, profile: PROFILE })
  expect('ok' in lease).toBe(true)
  if ('ok' in lease) await lease.ok.release()
})

it('provides modelPreparationResources on the same fiber, and its lease reads the facts of the injected commands', async () => {
  const commands = memoryCommands()
  await settleCall(commands, callOf('x'), requestWith(TWO))
  const { ctx } = await loaded(commands)
  expect(ctx.modelPreparationResources).toBeInstanceOf(ModelPreparationResourcesService)

  const lease = unbox(
    await ctx.modelPreparationResources.acquire({
      ...access,
      profile: PROFILE,
      lineage: { continues: callOf('x') },
    }),
  )
  expect(anchorOf(await measure(lease, requestWith(THREE)))).toEqual({ kind: 'hit' })
  expect(await lease.release()).toEqual({})
})

it('removes modelPreparationResources with the plugin, and a kept reference refuses a new lease', async () => {
  const commands = memoryCommands()
  await settleCall(commands, callOf('x'), requestWith(TWO))
  const { ctx, fiber, family, plugin } = await loaded(commands)
  const kept = ctx.modelPreparationResources
  const lease = unbox(
    await kept.acquire({ ...access, profile: PROFILE, lineage: { continues: callOf('x') } }),
  )

  await fiber.dispose()
  expect(ctx.modelPreparationResources).toBeUndefined()
  expect(await kept.acquire({ ...access, profile: PROFILE })).toEqual({
    failure: {
      kind: 'unavailable',
      dependency: 'model-request-preparation',
      diagnostic: 'preparation-plugin-unloaded',
    },
  })
  expect(anchorOf(await measure(lease, requestWith(THREE)))).toEqual({ kind: 'hit' })
  expect(await lease.release()).toEqual({})
  expect(family.released.count).toBe(1)

  await ctx.plugin(plugin, CONFIG)
  expect(ctx.modelPreparationResources).toBeInstanceOf(ModelPreparationResourcesService)
})

async function subject(releaseRejects: boolean) {
  const { ctx, family } = await loaded()
  family.faults.releaseRejects = releaseRejects
  return {
    context: ctx,
    input: { ...access, profile: PROFILE },
    dispose: async () => {
      await ctx.fiber.dispose()
    },
  }
}

for (const conformance of modelPreparationResourcesConformance({
  create: () => subject(false),
  createWithFailingRelease: () => subject(true),
})) {
  it(`conformance of modelPreparationResources: ${conformance.name}`, () => conformance.run())
}

describe('the call a prepared request continues', () => {
  const X = callOf('continued')
  const MARK = { blocks: 1, digest: 'a'.repeat(64) }
  const PREFIX = {
    blocks: 3,
    whole: 'b'.repeat(64),
    tools: MARK,
    system: MARK,
    marks: [{ at: 3, digest: 'b'.repeat(64), lifetime: '300' }],
    bytes: '900',
  }
  const fixed = requestWith(TWO)
  const [supplier] = fixed.suppliers
  const record = {
    materialization: {
      receipt: {
        supplier: supplier.adoption,
        representation: fixed.representation,
        payloadDigest: 'a'.repeat(64),
        wire: { prefix: PREFIX, relation: { kind: 'first', why: 'declared' } },
      },
    },
    account: {
      usage: [
        { name: 'input', state: 'known', lexeme: '4', unit: 'token' },
        { name: 'cache-read', state: 'known', lexeme: '90', unit: 'token' },
        { name: 'cache-write', state: 'known', lexeme: '6', unit: 'token' },
      ],
    },
    instants: { sent: '2026-12-07T10:00:00.000Z' },
  }
  async function prepared(answer: unknown) {
    const seen: unknown[] = []
    const commands: ModelCommands<unknown> = {
      ...memoryCommands(),
      dispatches: async input => {
        seen.push(input)
        return answer as Awaited<ReturnType<ModelCommands<unknown>['dispatches']>>
      },
    }
    const { ctx } = await loaded(commands)
    const reply = await ctx.modelRequestPreparation.prepare({
      ...access,
      profile: PROFILE,
      required: REQUIRED,
      assembled: { ...assembledOf(fixed), continues: X },
    })
    if (!('ok' in reply)) throw new Error(`prepare: ${JSON.stringify(reply.failure)}`)
    return { seen, chain: reply.ok.chain }
  }

  it('is read with the access of the caller and fixed into the request', async () => {
    const { seen, chain } = await prepared({ ok: [record] })
    expect(seen).toEqual([{ ...access, call: X }])
    expect(chain).toEqual({
      followUp: 'expected',
      change: 'none',
      continues: X,
      basis: {
        kind: 'known',
        supplier: supplier.adoption,
        prefix: PREFIX,
        continued: {
          call: X,
          cached: '96',
          total: '100',
          bytes: '900',
          lifetime: '300',
          at: '2026-12-07T10:00:00.000Z',
        },
      },
    })
  })

  it('carries what the call it continues was not accepted, of the messages still in the request (C4, C9)', async () => {
    const [first, second, gone] = requestWith([...TWO, user('u3')]).messages.map(m => m.id)
    const { chain } = await prepared({
      ok: [{ ...record, unaccepted: [first], notAccepted: [gone, second] }],
    })
    expect(chain?.basis).toMatchObject({ kind: 'known', unaccepted: [first, second] })
  })

  it('is unreadable, and the request is still formed, when the read is denied', async () => {
    const { chain } = await prepared({ failure: { kind: 'denied', action: 'read-account' } })
    expect(chain).toEqual({
      followUp: 'expected',
      change: 'none',
      continues: X,
      basis: { kind: 'unreadable' },
    })
  })
})
