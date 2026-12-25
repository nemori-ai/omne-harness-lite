import type { HostDevice } from '@omne-harness/execution-environment-contract'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { declare, deployment, list } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  createEnvironmentRegistry,
  RetirementPending,
  type EnvironmentRegistry,
  type RegistrationHolding,
} from '@omne-harness/execution-environment'
import {
  commandFacility,
  filesFacility,
  programFacility,
  screenFacility,
  terminalFacility,
  type EnvironmentAuthority,
  type EnvironmentProvider,
  type ExecutionEnvironment,
  type FacilityDescriptor,
  type FacilityKey,
  type ProviderRegistrations,
  type RecoveryAuthority,
} from '@omne-harness/execution-environment-contract'
import type { ScopeBindingSource } from '@omne-harness/runtime-context-contract'
import { screenBackendFor } from '@omne-harness/screen'
import {
  EXECUTION_FACILITIES_POINT,
  EXECUTION_PROVIDERS_POINT,
  ExecutionEnvironmentService,
  executionEnvironmentAuthorityKey,
  executionFacilitiesContract,
  executionProvidersContract,
  executionEnvironmentKey,
  executionRecoveryAuthorityKey,
  executionScopeBindingKey,
} from '@omne-harness/execution-environment-cordis-contract/cordis'
import { commandOptionsIssue, type HostCommandOptions } from './host-command.ts'
import { terminalSettings, type HostTerminalOptions } from './host-terminal.ts'
import type { HostFilesDomain } from './host-domain.ts'
import { createHostFilesProvider, type HostFilesProviderOptions } from './host-provider.ts'
import { hostSystem } from './host-platform.ts'
import { offeredScreen } from './host-screen.ts'

type EmptyConfig = {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    validate(
      value: unknown,
    ): { readonly value: object } | { readonly issues: readonly { readonly message: string }[] }
  }
}

const emptyConfig: EmptyConfig = {
  '~standard': {
    version: 1,
    vendor: 'omne-harness',
    validate(value: unknown) {
      if (value == null) return { value: {} }
      if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
        return { value: {} }
      return { issues: [{ message: 'configuration accepts no fields' }] }
    },
  },
}

/** What is kept of the files that others wrote to while they were changed. */
type Overwritten = Readonly<{ retainedBytes?: number; keepMs?: number }>

export type HostFilesConfig = Readonly<
  {
    drainBoundMs?: number
    stateDirectory?: string
    terminal?: HostTerminalOptions
    overwritten?: Overwritten
  } & HostCommandOptions
>

type ConfigResult<T> =
  | { readonly value: T }
  | { readonly issues: readonly { readonly message: string }[] }

type HostFilesConfigSchema = {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    validate(value: unknown): ConfigResult<HostFilesConfig>
  }
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const commandFields = [
  'maxBufferedBytes',
  'maxChunkBytes',
  'startBoundMs',
  'graceMs',
  'stopBoundMs',
  'probeRetryMs',
] as const
const residueNumberFields = ['retainedPerScope', 'retainedPollMs', 'retainedOutputBytes'] as const
const pathFields = ['stateDirectory'] as const
const numberFields = ['drainBoundMs', ...commandFields, ...residueNumberFields] as const
const hostFields: readonly string[] = [
  ...numberFields,
  ...pathFields,
  'terminal',
  'residuePolicy',
  'overwritten',
]
const overwrittenFields = ['retainedBytes', 'keepMs'] as const
const terminalFields = [
  ...commandFields,
  'maxControlBytes',
  'columns',
  'rows',
  'retainedCapacity',
  'betweenSegmentBytes',
] as const

function terminalConfig(value: unknown): ConfigResult<HostTerminalOptions> {
  if (!isPlainRecord(value))
    return { issues: [{ message: 'terminal configuration must be an object' }] }
  if (Object.keys(value).some(key => !terminalFields.some(field => field === key)))
    return { issues: [{ message: 'terminal configuration has an unknown field' }] }
  const options: { -readonly [K in keyof HostTerminalOptions]: HostTerminalOptions[K] } = {}
  for (const name of terminalFields) {
    const field = value[name]
    if (field === undefined) continue
    if (typeof field !== 'number')
      return { issues: [{ message: `terminal ${name} must be a number` }] }
    options[name] = field
  }
  try {
    terminalSettings(options)
  } catch (error) {
    return {
      issues: [
        { message: error instanceof Error ? error.message : 'invalid terminal configuration' },
      ],
    }
  }
  return { value: options }
}

function overwrittenConfig(value: unknown): ConfigResult<Overwritten> {
  if (!isPlainRecord(value))
    return { issues: [{ message: 'overwritten configuration must be an object' }] }
  if (Object.keys(value).some(key => !overwrittenFields.some(field => field === key)))
    return { issues: [{ message: 'overwritten configuration has an unknown field' }] }
  const options: { -readonly [K in keyof Overwritten]: Overwritten[K] } = {}
  for (const name of overwrittenFields) {
    const field = value[name]
    if (field === undefined) continue
    if (typeof field !== 'number' || !Number.isSafeInteger(field) || field < 1)
      return { issues: [{ message: `overwritten ${name} must be a positive safe integer` }] }
    options[name] = field
  }
  return { value: options }
}

function hostConfigIssue(value: Readonly<Record<string, unknown>>): string | undefined {
  const unknownKey = Object.keys(value).find(key => !hostFields.includes(key))
  if (unknownKey !== undefined) return `configuration has no field ${unknownKey}`
  const bound = value['drainBoundMs']
  if (bound !== undefined && (typeof bound !== 'number' || !Number.isFinite(bound) || bound < 0))
    return 'drainBoundMs must be a finite number, zero or more'
  for (const name of pathFields) {
    const path = value[name]
    if (path !== undefined && (typeof path !== 'string' || !isAbsolute(path)))
      return `${name} must be an absolute path`
  }
  return commandOptionsIssue(value)
}

const hostFilesConfig: HostFilesConfigSchema = {
  '~standard': {
    version: 1,
    vendor: 'omne-harness',
    validate(value: unknown): ConfigResult<HostFilesConfig> {
      if (value == null) return { value: {} }
      if (!isPlainRecord(value)) return { issues: [{ message: 'configuration must be an object' }] }
      const issue = hostConfigIssue(value)
      if (issue !== undefined) return { issues: [{ message: issue }] }
      const config: { -readonly [K in keyof HostFilesConfig]: HostFilesConfig[K] } = {}
      for (const name of numberFields) {
        const field = value[name]
        if (typeof field === 'number') config[name] = field
      }
      for (const name of pathFields) {
        const field = value[name]
        if (typeof field === 'string') config[name] = field
      }
      const policy = value['residuePolicy']
      if (policy === 'retain' || policy === 'stop') config.residuePolicy = policy
      if (value['terminal'] !== undefined) {
        const terminal = terminalConfig(value['terminal'])
        if ('issues' in terminal) return terminal
        config.terminal = terminal.value
      }
      if (value['overwritten'] !== undefined) {
        const overwritten = overwrittenConfig(value['overwritten'])
        if ('issues' in overwritten) return overwritten
        config.overwritten = overwritten.value
      }
      return { value: config }
    },
  },
}

function commandOptionsOf(config: HostFilesConfig): HostCommandOptions {
  const options: { -readonly [K in keyof HostCommandOptions]: HostCommandOptions[K] } = {}
  for (const name of [...commandFields, ...residueNumberFields])
    if (config[name] !== undefined) options[name] = config[name]
  if (config.residuePolicy !== undefined) options.residuePolicy = config.residuePolicy
  return options
}

type Operation<P, O extends keyof ExecutionEnvironment<P>> = {
  args: Parameters<ExecutionEnvironment<P>[O]>
  result: ReturnType<ExecutionEnvironment<P>[O]>
}

export class ExecutionEnvironmentRegistry<P> extends ExecutionEnvironmentService<P> {
  static readonly Config = emptyConfig
  static readonly inject = [dynamisKey]
  private readonly registry: EnvironmentRegistry<P>
  private readonly tree: DynamisService
  private readonly heldAs: <T>(tree: DynamisService, register: () => T) => T

  constructor(ctx: Context) {
    super(ctx)
    const tree = (this.tree = ctx.get(dynamisKey) as DynamisService)
    let holder: DynamisService | undefined
    this.heldAs = (caller, register) => {
      holder = caller
      try {
        return register()
      } finally {
        holder = undefined
      }
    }
    tree.put([declare(executionProvidersContract), declare(executionFacilitiesContract)])
    const on = (point: string): RegistrationHolding => ({
      hold: (key, digest, item) => {
        if (holder === undefined)
          throw new Error('a registration is held outside a registering call')
        return holder.put([{ point, key, id: '', scope: deployment, rank: 0, digest, item }])
      },
      current: () => {
        const read = list<object>(tree.registry(), point, null, deployment)
        return read.kind === 'read' ? read.items.map(({ entry }) => entry.item) : []
      },
    })
    const recovery: RecoveryAuthority = {
      async authorizeRecovery(access, scope, resources) {
        const authority = ctx.get(executionRecoveryAuthorityKey)
        if (authority === undefined) return 'unavailable'
        return authority.authorizeRecovery(access, scope, resources)
      },
    }
    const authority: EnvironmentAuthority<P> = {
      async authorize(access, action) {
        const port = ctx.get(executionEnvironmentAuthorityKey)
        if (port === undefined) return { kind: 'unavailable' }
        const decision = await port.authorize(access, action)
        return decision.kind === 'authorized'
          ? { kind: 'authorized', principal: access.principal, current: () => decision.current() }
          : decision
      },
    }
    const bindings: ScopeBindingSource = {
      async lookup(scope) {
        const source = ctx.get(executionScopeBindingKey)
        if (source === undefined) return { kind: 'unavailable' }
        return source.lookup(scope)
      },
    }
    const holding = {
      providers: on(EXECUTION_PROVIDERS_POINT),
      facilities: on(EXECUTION_FACILITIES_POINT),
    }
    const logger = ctx.logger('executionEnvironment')
    const registry = createEnvironmentRegistry<P>({
      recovery,
      authority,
      bindings,
      holding,
      diagnose: ({ event, acquisition, detail }) =>
        logger.warn(
          `${event} acquisition=${JSON.stringify(acquisition)}${detail === undefined ? '' : ` ${detail}`}`,
        ),
    })
    this.registry = registry
    ctx.effect(
      () => async () => {
        const closed = await registry.close()
        if (closed.kind === 'pending')
          throw new RetirementPending('The environment registry', closed.resources)
      },
      'executionEnvironment.close',
    )
  }

  protected onResolvePlacement(
    ...args: Operation<P, 'resolvePlacement'>['args']
  ): Operation<P, 'resolvePlacement'>['result'] {
    return this.registry.resolvePlacement(...args)
  }
  protected onAcquire(...args: Operation<P, 'acquire'>['args']): Operation<P, 'acquire'>['result'] {
    return this.registry.acquire(...args)
  }
  protected onInspectAcquisition(
    ...args: Operation<P, 'inspectAcquisition'>['args']
  ): Operation<P, 'inspectAcquisition'>['result'] {
    return this.registry.inspectAcquisition(...args)
  }
  protected onInspectRecoveryAcquisition(
    ...args: Operation<P, 'inspectRecoveryAcquisition'>['args']
  ): Operation<P, 'inspectRecoveryAcquisition'>['result'] {
    return this.registry.inspectRecoveryAcquisition(...args)
  }
  protected onDescribe(
    ...args: Operation<P, 'describe'>['args']
  ): Operation<P, 'describe'>['result'] {
    return this.registry.describe(...args)
  }
  protected onObserveRetained(
    ...args: Operation<P, 'observeRetained'>['args']
  ): Operation<P, 'observeRetained'>['result'] {
    return this.registry.observeRetained(...args)
  }
  protected onRecoverOwned(
    ...args: Operation<P, 'recoverOwned'>['args']
  ): Operation<P, 'recoverOwned'>['result'] {
    return this.registry.recoverOwned(...args)
  }
  protected onReleaseScope(
    ...args: Operation<P, 'releaseScope'>['args']
  ): Operation<P, 'releaseScope'>['result'] {
    return this.registry.releaseScope(...args)
  }
  protected onRecoverResources(
    ...args: Operation<P, 'recoverResources'>['args']
  ): Operation<P, 'recoverResources'>['result'] {
    return this.registry.recoverResources(...args)
  }

  protected onRegisterFacility<K extends FacilityKey>(
    descriptor: FacilityDescriptor<K>,
  ): ReturnType<ProviderRegistrations['registerFacility']> {
    const dispose = this.ctx.effect(
      () => this.holding(() => this.registry.registerFacility(descriptor)),
      `executionEnvironment.registerFacility(${descriptor.key})`,
    )
    return () => Promise.resolve(dispose())
  }

  protected onRegisterProvider(
    provider: EnvironmentProvider,
  ): ReturnType<ProviderRegistrations['registerProvider']> {
    let remove: () => Promise<void> = async () => undefined
    this.ctx.effect(() => {
      remove = this.holding(() => this.registry.registerProvider(provider))
      return () => remove()
    }, `executionEnvironment.registerProvider(${provider.name})`)
    return () => remove()
  }

  /** Runs a registration with the caller's own view of the registry, read from `this`, so it is held as the caller. */
  private holding<T>(register: () => T): T {
    const { tree } = this
    return this.heldAs(tree, register)
  }
}

export const filesFacilityPlugin = {
  name: 'filesFacility',
  Config: emptyConfig,
  inject: { [executionEnvironmentKey]: { caller: 'provider' } },
  apply(ctx: Context) {
    ctx.executionEnvironment.registerFacility(filesFacility)
  },
}

export const commandFacilityPlugin = {
  name: 'commandFacility',
  Config: emptyConfig,
  inject: { [executionEnvironmentKey]: { caller: 'provider' } },
  apply(ctx: Context) {
    ctx.executionEnvironment.registerFacility(commandFacility)
  },
}

export const terminalFacilityPlugin = {
  name: 'terminalFacility',
  Config: emptyConfig,
  inject: { [executionEnvironmentKey]: { caller: 'provider' } },
  apply(ctx: Context) {
    ctx.executionEnvironment.registerFacility(terminalFacility)
  },
}

export const screenFacilityPlugin = {
  name: 'screenFacility',
  Config: emptyConfig,
  inject: { [executionEnvironmentKey]: { caller: 'provider' } },
  apply(ctx: Context) {
    ctx.executionEnvironment.registerFacility(screenFacility)
  },
}

export const programFacilityPlugin = {
  name: 'programFacility',
  Config: emptyConfig,
  inject: { [executionEnvironmentKey]: { caller: 'provider' } },
  apply(ctx: Context) {
    ctx.executionEnvironment.registerFacility(programFacility)
  },
}

export type HostFilesExtras = Readonly<{ devices?: readonly HostDevice[] }>

/** The screen backend of the system this process runs on, if the host is to offer `screen`. */
export const hostScreen = (platform = hostSystem().os) =>
  offeredScreen(() => screenBackendFor(platform))

export function createHostFilesPlugin(domain: HostFilesDomain) {
  return {
    name: 'hostFiles',
    Config: hostFilesConfig,
    inject: { [executionEnvironmentKey]: { caller: 'provider' } },
    apply(ctx: Context, config: HostFilesConfig = {}, extras: HostFilesExtras = {}) {
      const logger = ctx.logger('executionEnvironment.hostFiles')
      const { retainedBytes, keepMs } = config.overwritten ?? {}
      const options: HostFilesProviderOptions = {
        domain,
        limits: {
          ...(retainedBytes === undefined ? {} : { overwrittenRetainedBytes: retainedBytes }),
          ...(keepMs === undefined ? {} : { overwrittenKeepMs: keepMs }),
        },
        diagnose: diagnostic => logger.error(diagnostic),
        command: commandOptionsOf(config),
        ...(config.terminal === undefined ? {} : { terminal: config.terminal }),
        ...(config.drainBoundMs === undefined ? {} : { drainBoundMs: config.drainBoundMs }),
        ...(config.stateDirectory === undefined ? {} : { stateDirectory: config.stateDirectory }),
        ...(extras.devices === undefined ? {} : { devices: extras.devices }),
      }
      return ctx.executionEnvironment.registerProvider(createHostFilesProvider(options))
    },
  }
}
