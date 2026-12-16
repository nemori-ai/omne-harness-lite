import { type Context, Service } from '@deepseek-ai/cordis'
import type { Contract, Scopes } from '@omne-harness/dynamis'
import type { ScopeBindingSource } from '@omne-harness/runtime-context-contract'
import type {
  EnvironmentAuthority,
  ExecutionEnvironment,
  FacilityDescriptor,
  FacilityKey,
  ProviderRegistrations,
  RecoveryAuthority,
} from '@omne-harness/execution-environment-contract'

type Operation<P, O extends keyof ExecutionEnvironment<P>> = {
  args: Parameters<ExecutionEnvironment<P>[O]>
  result: ReturnType<ExecutionEnvironment<P>[O]>
}

/** Caller classes are assembly declarations, never an authorization credential. */
export type ExecutionEnvironmentIntercept = { caller: 'integrator' | 'maintainer' | 'provider' }
export type CallerClass = ExecutionEnvironmentIntercept['caller']
export type ServiceFace = 'environment' | 'recovery' | 'registration'
export type ServiceOperation = keyof ExecutionEnvironment<unknown> | keyof ProviderRegistrations
export const operationFaces: Readonly<Record<ServiceOperation, ServiceFace>> = Object.freeze({
  resolvePlacement: 'environment',
  acquire: 'environment',
  inspectAcquisition: 'environment',
  describe: 'environment',
  observeRetained: 'environment',
  inspectRecoveryAcquisition: 'recovery',
  recoverOwned: 'recovery',
  releaseScope: 'recovery',
  recoverResources: 'recovery',
  registerFacility: 'registration',
  registerProvider: 'registration',
})
export const faceCallers: Readonly<Record<ServiceFace, CallerClass>> = Object.freeze({
  environment: 'integrator',
  recovery: 'maintainer',
  registration: 'provider',
})
export class CallerClassMismatch extends Error {
  readonly operation: ServiceOperation
  readonly expected: CallerClass
  readonly declared: unknown
  constructor(operation: ServiceOperation, expected: CallerClass, declared: unknown) {
    super(`Caller declaration does not match ${operation}; expected ${expected}`)
    this.name = 'CallerClassMismatch'
    this.operation = operation
    this.expected = expected
    this.declared = declared
  }
}

/** @owner packages/execution/execution-environment-cordis-contract */
export abstract class ExecutionEnvironmentService<P>
  extends Service<ExecutionEnvironmentIntercept>
  implements ExecutionEnvironment<P>, ProviderRegistrations
{
  static readonly provide = 'executionEnvironment'
  constructor(ctx: Context) {
    super(ctx, ExecutionEnvironmentService.provide)
  }
  private callerRefusal(operation: ServiceOperation): CallerClassMismatch | undefined {
    const config: unknown = this[Service.resolveConfig]()
    const present = typeof config === 'object' && config !== null && 'caller' in config
    const declared = present ? Reflect.get(config, 'caller') : undefined
    const face = operationFaces[operation]
    if (!present && face !== 'registration') return undefined
    const expected = faceCallers[face]
    return declared === expected
      ? undefined
      : new CallerClassMismatch(operation, expected, declared)
  }
  resolvePlacement(
    ...args: Operation<P, 'resolvePlacement'>['args']
  ): Operation<P, 'resolvePlacement'>['result'] {
    if (this.callerRefusal('resolvePlacement'))
      return Promise.resolve({ kind: 'rejected', reason: 'callerMismatch' })
    return this.onResolvePlacement(...args)
  }
  protected abstract onResolvePlacement(
    ...args: Operation<P, 'resolvePlacement'>['args']
  ): Operation<P, 'resolvePlacement'>['result']
  acquire(...args: Operation<P, 'acquire'>['args']): Operation<P, 'acquire'>['result'] {
    if (this.callerRefusal('acquire'))
      return Promise.resolve({ kind: 'rejected', reason: 'callerMismatch' })
    return this.onAcquire(...args)
  }
  protected abstract onAcquire(
    ...args: Operation<P, 'acquire'>['args']
  ): Operation<P, 'acquire'>['result']
  inspectAcquisition(
    ...args: Operation<P, 'inspectAcquisition'>['args']
  ): Operation<P, 'inspectAcquisition'>['result'] {
    if (this.callerRefusal('inspectAcquisition'))
      return Promise.resolve({ kind: 'refused', reason: 'callerMismatch' })
    return this.onInspectAcquisition(...args)
  }
  protected abstract onInspectAcquisition(
    ...args: Operation<P, 'inspectAcquisition'>['args']
  ): Operation<P, 'inspectAcquisition'>['result']
  inspectRecoveryAcquisition(
    ...args: Operation<P, 'inspectRecoveryAcquisition'>['args']
  ): Operation<P, 'inspectRecoveryAcquisition'>['result'] {
    if (this.callerRefusal('inspectRecoveryAcquisition'))
      return Promise.resolve({ kind: 'refused', reason: 'callerMismatch' })
    return this.onInspectRecoveryAcquisition(...args)
  }
  protected abstract onInspectRecoveryAcquisition(
    ...args: Operation<P, 'inspectRecoveryAcquisition'>['args']
  ): Operation<P, 'inspectRecoveryAcquisition'>['result']
  describe(...args: Operation<P, 'describe'>['args']): Operation<P, 'describe'>['result'] {
    if (this.callerRefusal('describe'))
      return Promise.resolve({ kind: 'rejected', reason: 'callerMismatch' })
    return this.onDescribe(...args)
  }
  protected abstract onDescribe(
    ...args: Operation<P, 'describe'>['args']
  ): Operation<P, 'describe'>['result']
  observeRetained(
    ...args: Operation<P, 'observeRetained'>['args']
  ): Operation<P, 'observeRetained'>['result'] {
    if (this.callerRefusal('observeRetained'))
      return Promise.resolve({ kind: 'rejected', reason: 'callerMismatch' })
    return this.onObserveRetained(...args)
  }
  protected abstract onObserveRetained(
    ...args: Operation<P, 'observeRetained'>['args']
  ): Operation<P, 'observeRetained'>['result']
  recoverOwned(
    ...args: Operation<P, 'recoverOwned'>['args']
  ): Operation<P, 'recoverOwned'>['result'] {
    if (this.callerRefusal('recoverOwned'))
      return Promise.resolve({ kind: 'rejected', reason: 'callerMismatch' })
    return this.onRecoverOwned(...args)
  }
  protected abstract onRecoverOwned(
    ...args: Operation<P, 'recoverOwned'>['args']
  ): Operation<P, 'recoverOwned'>['result']
  releaseScope(
    ...args: Operation<P, 'releaseScope'>['args']
  ): Operation<P, 'releaseScope'>['result'] {
    if (this.callerRefusal('releaseScope'))
      return Promise.resolve({ kind: 'rejected', reason: 'callerMismatch' })
    return this.onReleaseScope(...args)
  }
  protected abstract onReleaseScope(
    ...args: Operation<P, 'releaseScope'>['args']
  ): Operation<P, 'releaseScope'>['result']
  recoverResources(
    ...args: Operation<P, 'recoverResources'>['args']
  ): Operation<P, 'recoverResources'>['result'] {
    if (this.callerRefusal('recoverResources'))
      return Promise.resolve({ kind: 'rejected', reason: 'callerMismatch' })
    return this.onRecoverResources(...args)
  }
  protected abstract onRecoverResources(
    ...args: Operation<P, 'recoverResources'>['args']
  ): Operation<P, 'recoverResources'>['result']
  registerFacility<K extends FacilityKey>(
    descriptor: FacilityDescriptor<K>,
  ): ReturnType<ProviderRegistrations['registerFacility']> {
    const refusal = this.callerRefusal('registerFacility')
    if (refusal) throw refusal
    return this.onRegisterFacility(descriptor)
  }
  protected abstract onRegisterFacility<K extends FacilityKey>(
    descriptor: FacilityDescriptor<K>,
  ): ReturnType<ProviderRegistrations['registerFacility']>
  registerProvider(
    ...args: Parameters<ProviderRegistrations['registerProvider']>
  ): ReturnType<ProviderRegistrations['registerProvider']> {
    const refusal = this.callerRefusal('registerProvider')
    if (refusal) throw refusal
    return this.onRegisterProvider(...args)
  }
  protected abstract onRegisterProvider(
    ...args: Parameters<ProviderRegistrations['registerProvider']>
  ): ReturnType<ProviderRegistrations['registerProvider']>
}

export const executionEnvironmentKey = ExecutionEnvironmentService.provide

/**
 * The recovery authority of the execution environment as a service. The assembly entry provides it
 * by loading a subclass; the Service implementation reads it on each recovery operation and treats
 * its absence as `unavailable`. It is an optional dependency, so nobody writes it in `inject`.
 *
 * @owner packages/execution/execution-environment-cordis-contract
 */
export abstract class ExecutionRecoveryAuthorityService
  extends Service
  implements RecoveryAuthority
{
  static readonly provide = 'executionRecoveryAuthority'
  constructor(ctx: Context) {
    super(ctx, ExecutionRecoveryAuthorityService.provide)
  }
  abstract authorizeRecovery(
    ...args: Parameters<RecoveryAuthority['authorizeRecovery']>
  ): ReturnType<RecoveryAuthority['authorizeRecovery']>
}

export const executionRecoveryAuthorityKey = ExecutionRecoveryAuthorityService.provide

/**
 * The environment authority port as a service. The assembly entry provides it by loading a
 * subclass; the Service implementation reads it from its own load context on each ordinary
 * operation and treats its absence as `unavailable`. It is an optional dependency.
 *
 * @owner packages/execution/execution-environment-cordis-contract
 */
export abstract class ExecutionEnvironmentAuthorityService<P = unknown>
  extends Service
  implements EnvironmentAuthority<P>
{
  static readonly provide = 'executionEnvironmentAuthority'
  constructor(ctx: Context) {
    super(ctx, ExecutionEnvironmentAuthorityService.provide)
  }
  abstract authorize(
    ...args: Parameters<EnvironmentAuthority<P>['authorize']>
  ): ReturnType<EnvironmentAuthority<P>['authorize']>
}

export const executionEnvironmentAuthorityKey = ExecutionEnvironmentAuthorityService.provide

/**
 * The trusted scope binding source as a service, with the same rules as the environment authority.
 * The binding type belongs to the Runtime Context contract.
 *
 * @owner packages/execution/execution-environment-cordis-contract
 */
export abstract class ExecutionScopeBindingService extends Service implements ScopeBindingSource {
  static readonly provide = 'executionScopeBinding'
  constructor(ctx: Context) {
    super(ctx, ExecutionScopeBindingService.provide)
  }
  abstract lookup(
    ...args: Parameters<ScopeBindingSource['lookup']>
  ): ReturnType<ScopeBindingSource['lookup']>
}

export const executionScopeBindingKey = ExecutionScopeBindingService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    executionEnvironment: ExecutionEnvironmentService<unknown>
    executionRecoveryAuthority: ExecutionRecoveryAuthorityService
    executionEnvironmentAuthority: ExecutionEnvironmentAuthorityService<unknown>
    executionScopeBinding: ExecutionScopeBindingService
  }
}

export const EXECUTION_PROVIDERS_POINT = 'execution.providers'
export const EXECUTION_FACILITIES_POINT = 'execution.facilities'

const JUDGES: Scopes = Object.freeze({
  only: 'deployment',
  why: 'judges-or-records',
  note: 'Where an action runs and whether an environment admits it are where an action is allowed; a plugin cannot put them.',
})

const registration = {
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  resolve: 'conflict',
  binding: 'run',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  scopes: JUDGES,
} as const

/** The providers of execution environments, by name and generation. */
const EXECUTION_PROVIDER_EXAMPLE = [
  'The deployment puts one, it is not published:',
  '{ point: "execution.providers", key: "<name>#<generation>", item: { provider, identity } }',
].join('\n')

export const executionProvidersContract: Contract = Object.freeze({
  ...registration,
  name: EXECUTION_PROVIDERS_POINT,
  title: '执行环境的提供者',
  key: 'the name and the generation of the provider, <name>@<generation>',
  gives: 'the placement, the scope and the access of an acquisition',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ provider: 'object', identity: 'object' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one provider an acquisition can be placed on',
      fields: Object.freeze({
        provider: Object.freeze({
          shape: Object.freeze({ kind: 'json' }),
          says: 'what it offers and how a placement reaches it',
        }),
        identity: Object.freeze({
          shape: Object.freeze({ kind: 'json' }),
          says: 'which provider this is, by name and generation',
        }),
      }),
    } as const),
  }),
  trial:
    'It is put by the deployment; an acquisition placed on it shows this identity in the execution log.',
  onError:
    'a name and generation held twice serves no placement; the resources it already leased are recovered as usual',
  summary:
    'The providers an acquisition can be placed on. A provider being retired is no longer here, though its leased resources are still recovered through it.',
  example: EXECUTION_PROVIDER_EXAMPLE,
})

/** The facilities an environment offers, by key. */
const EXECUTION_FACILITY_EXAMPLE = [
  'The deployment puts one, it is not published:',
  '{ point: "execution.facilities", key: "<facility>", item: { key, operations, guarded } }',
].join('\n')

export const executionFacilitiesContract: Contract = Object.freeze({
  ...registration,
  name: EXECUTION_FACILITIES_POINT,
  title: '执行环境的设施',
  key: 'the key of the facility, for example command or files',
  gives: 'nothing: the item declares the operations of the facility',
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({ key: 'string', operations: 'array', guarded: 'array' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one facility an execution environment offers',
      fields: Object.freeze({
        key: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'which facility this is; it is the key too',
        }),
        operations: Object.freeze({
          shape: Object.freeze({ kind: 'array', item: Object.freeze({ kind: 'text' }) }),
          says: 'what may be done with it',
        }),
        guarded: Object.freeze({
          shape: Object.freeze({ kind: 'array', item: Object.freeze({ kind: 'text' }) }),
          says: 'the operations that need a decision before they run',
        }),
      }),
    } as const),
  }),
  onError: 'a facility declared twice is offered by no provider',
  summary:
    'The facilities a placement can require, each with its operations and which of them are guarded.',
  trial:
    'It is put by the deployment; a facility an execution asks for is answered from what it lists.',
  example: EXECUTION_FACILITY_EXAMPLE,
})
