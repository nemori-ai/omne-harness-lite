import type { Context } from '@deepseek-ai/cordis'
import {
  organizationEquals,
  tenantCodec,
  tenantEquals,
  type TenantId,
} from '@omne-harness/legal-identity'
import {
  createModelPreparationResources,
  type PreparationBindingSource,
  type SupplierPort,
} from '@omne-harness/model'
import { basisFor, chainBasisOf } from '@omne-harness/model/commands'
import {
  chainOf,
  chatNeedOf,
  type ChainBasis,
  meetsNeed,
  outputCapOf,
  type LlmModelRequest,
  type ModelFailure,
  type ModelPreparationLease,
  type ModelPreparationResources,
  type ModelProfile,
  type ParameterAdoption,
  type ProfileScope,
  type ReplayDeclaration,
  type Reply,
} from '@omne-harness/model-contract'
import {
  judgeModelRequest,
  judgeReplayDeclaration,
  type ModelCommands,
  type ModelRequestPreparation,
} from '@omne-harness/model-contract/provider'
import {
  ModelPreparationResourcesService,
  ModelRequestPreparationService,
  modelCommandsKey,
} from '@omne-harness/model-cordis-contract/cordis'
import { modelPreparationConfigSchema, type ModelPreparationSettings } from './config.ts'

const DEPENDENCY = 'model-request-preparation'

const PLUGIN_GONE: ModelFailure = Object.freeze({
  kind: 'unavailable',
  dependency: DEPENDENCY,
  diagnostic: 'preparation-plugin-unloaded',
})

type PrepareInput = Parameters<ModelRequestPreparation<unknown>['prepare']>[0]
type Failed = { failure: ModelFailure }

function scopeFailure(scope: ProfileScope, tenant: TenantId): ModelFailure | null {
  switch (scope.kind) {
    case 'factory':
      return null
    case 'organization':
      return organizationEquals(scope.organization, tenant.organization)
        ? null
        : { kind: 'denied', action: 'prepare' }
    case 'tenant':
      return tenantEquals(scope.tenant, tenant) ? null : { kind: 'denied', action: 'prepare' }
  }
}

function qualify(input: PrepareInput): ModelFailure | null {
  if (!tenantCodec.encode(input.tenant).ok) return { kind: 'denied', action: 'tenant' }
  const scope = scopeFailure(input.profile.identity.scope, input.tenant)
  if (scope !== null) return scope
  if (input.profile.availability === 'withdrawn')
    return { kind: 'invalid', field: 'profile', reason: 'withdrawn' }
  if (!meetsNeed(input.profile.definition, chatNeedOf(input.required)))
    return { kind: 'invalid', field: 'required.modalities', reason: 'modality' }
  return null
}

function declarationsOf(
  suppliers: ModelProfile['definition']['suppliers'],
): { ok: readonly [ReplayDeclaration, ...ReplayDeclaration[]] } | Failed {
  const [head, ...rest] = suppliers
  const first = judgeReplayDeclaration(head, 0)
  if (!('ok' in first)) return first
  const more: ReplayDeclaration[] = []
  for (const [offset, supplier] of rest.entries()) {
    const declared = judgeReplayDeclaration(supplier, offset + 1)
    if (!('ok' in declared)) return declared
    more.push(declared.ok)
  }
  return { ok: [first.ok, ...more] }
}

type Binding = ModelPreparationLease['bindings'][number]

function parametersOf(
  binding: Binding,
  input: Parameters<Binding['rules']['plan']>[0],
): { ok: readonly ParameterAdoption[] } | Failed {
  if (binding.rules.parameters !== undefined) return binding.rules.parameters(input)
  const planned = binding.rules.plan(input)
  return 'ok' in planned ? { ok: planned.ok.parameters } : planned
}

/** The call the request continues, read with the access of its caller; away or unread, it is unreadable. */
async function basisOf(reads: Reads | null, input: PrepareInput): Promise<ChainBasis | undefined> {
  const { continues } = input.assembled
  if (continues === null) return undefined
  if (reads === null) return { kind: 'unreadable' }
  return basisFor(await chainBasisOf(reads, input, continues), input.assembled.messages)
}

function withOutputCap(
  parameters: LlmModelRequest['parameters'],
  context: Parameters<typeof outputCapOf>[0],
  replyCapacityBytes: number | undefined,
): LlmModelRequest['parameters'] {
  if (parameters.some(parameter => parameter.kind === 'max-output-tokens')) return parameters
  const cap = outputCapOf(context, replyCapacityBytes)
  return cap === null
    ? parameters
    : [...parameters, { kind: 'max-output-tokens', value: String(cap) }]
}

function requestOf(
  input: PrepareInput,
  lease: ModelPreparationLease,
  basis: ChainBasis | undefined,
  replyCapacityBytes: number | undefined,
): { ok: LlmModelRequest } | Failed {
  const { profile, assembled } = input
  const adoptions: ParameterAdoption[] = []
  for (const binding of lease.bindings) {
    const planned = parametersOf(binding, { profile, supplier: binding.supplier, assembled })
    if (!('ok' in planned)) return planned
    adoptions.push(...planned.ok)
  }
  const declarations = declarationsOf(profile.definition.suppliers)
  if (!('ok' in declarations)) return declarations
  const judged = judgeModelRequest('llm', {
    kind: 'llm',
    profile: profile.adoption,
    contextWindow: {
      tokens: profile.definition.context.window.provided,
      output: profile.definition.context.output.provided,
      compactionTriggerPercent: profile.definition.context.compactionTriggerPercent,
    },
    suppliers: lease.bindings.map(binding => binding.supplier),
    fallback: profile.definition.fallback,
    retryPolicy: profile.definition.retryPolicy,
    parameters: withOutputCap(assembled.parameters, profile.definition.context, replyCapacityBytes),
    system: assembled.system,
    messages: assembled.messages,
    tools: assembled.tools,
    toolChoice: assembled.toolChoice,
    ...(assembled.replay === 'off' && { replay: 'off' }),
    declarations: declarations.ok,
    representation: assembled.representation,
    parameterAdoptions: adoptions,
    source: assembled.source,
    chain: chainOf(assembled, basis),
  })
  if ('ok' in judged) return judged
  return {
    failure: { kind: 'invalid', field: judged.failure.field, reason: judged.failure.reason },
  }
}

export type ModelPreparationPluginOptions = Readonly<{
  bindings: PreparationBindingSource
  supplierOf: SupplierPort<unknown>
  replyCapacityBytes?: number
  /** How the assembly reads the facts of earlier calls, for one that qualifies every reader. */
  readFacts?: (commands: ModelCommands<unknown>) => Pick<ModelCommands<unknown>, 'dispatches'>
  /** The present moment in milliseconds, read at each ask; absent or not a number: no entry is told alive or expired. */
  now?: () => number
}>

export type ModelRequestPreparationPluginClass = {
  new (ctx: Context, settings: ModelPreparationSettings): ModelRequestPreparationService<unknown>
  readonly inject: string[]
  readonly Config: typeof modelPreparationConfigSchema
}

type Reads = Pick<ModelCommands<unknown>, 'dispatches'>
type Live = { current: ModelPreparationResources<unknown> | null; reads?: Reads | null }
type Acquire = ModelPreparationResources<unknown>['acquire']
type Continued = ModelPreparationResources<unknown>['continued']

class ModelPreparationResourcesLocal extends ModelPreparationResourcesService<unknown> {
  private readonly leases: ModelPreparationResources<unknown>

  constructor(ctx: Context, leases: ModelPreparationResources<unknown>) {
    super(ctx)
    this.leases = leases
  }

  acquire(...args: Parameters<Acquire>): ReturnType<Acquire> {
    return this.leases.acquire(...args)
  }

  continued(...args: Parameters<Continued>): ReturnType<Continued> {
    return this.leases.continued(...args)
  }
}

export type ModelPreparationPlugin = Readonly<{
  plugin: ModelRequestPreparationPluginClass
  resources: ModelPreparationResources<unknown>
}>

function createPluginClass(
  options: ModelPreparationPluginOptions,
  live: Live,
): ModelRequestPreparationPluginClass {
  const leases = gate(live)

  async function prepareOver(input: PrepareInput): Reply<LlmModelRequest> {
    const refused = qualify(input)
    if (refused !== null) return { failure: refused }
    const leased = await leases.acquire({
      principal: input.principal,
      tenant: input.tenant,
      profile: input.profile,
    })
    if (!('ok' in leased)) return leased
    let formed: { ok: LlmModelRequest } | Failed
    try {
      formed = requestOf(
        input,
        leased.ok,
        await basisOf(live.reads ?? null, input),
        options.replyCapacityBytes,
      )
    } catch (error) {
      await leased.ok.release()
      throw error
    }
    const released = await leased.ok.release()
    if (released.failure !== undefined) return { failure: released.failure }
    return formed
  }

  return class ModelRequestPreparationLocalPlugin extends ModelRequestPreparationService<unknown> {
    static readonly inject = [modelCommandsKey]
    static readonly Config = modelPreparationConfigSchema

    readonly prepare: ModelRequestPreparation<unknown>['prepare']

    constructor(ctx: Context, settings: ModelPreparationSettings) {
      super(ctx)
      const reads = options.readFacts?.(ctx.modelCommands) ?? ctx.modelCommands
      const resources = createModelPreparationResources<unknown>({
        commands: reads,
        bindings: options.bindings,
        supplierOf: options.supplierOf,
        maxCitedCalls: settings.maxCitedCalls,
        ...(options.now === undefined ? {} : { now: options.now }),
      })
      this.prepare = prepareOver
      live.current = resources
      live.reads = reads
      const own: Live = { current: resources }
      new ModelPreparationResourcesLocal(ctx, gate(own))
      ctx.fiber.effect(() => () => {
        own.current = null
        if (live.current === resources) Object.assign(live, { current: null, reads: null })
      })
    }
  }
}

function gate(live: Live): ModelPreparationResources<unknown> {
  return {
    async acquire(input) {
      const resources = live.current
      return resources === null ? { failure: PLUGIN_GONE } : resources.acquire(input)
    },
    async continued(input) {
      const resources = live.current
      return resources === null ? { failure: PLUGIN_GONE } : resources.continued(input)
    },
  }
}

export function createModelRequestPreparationPlugin(
  options: ModelPreparationPluginOptions,
): ModelPreparationPlugin {
  const live: Live = { current: null }
  return { plugin: createPluginClass(options, live), resources: gate(live) }
}
