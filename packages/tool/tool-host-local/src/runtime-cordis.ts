import { createToolForwardRuntime, createToolProgramRuntime } from '@omne-harness/tool'
import type { ToolForwardRuntime, ToolProgramRuntime } from '@omne-harness/tool-contract/provider'
import type { Context } from '@deepseek-ai/cordis'
import { fail } from '@omne-harness/operation-result'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { ToolInstanceHostService } from '@omne-harness/tool-cordis-contract/cordis'
import { executorCalls } from './call-liveness.ts'
import { createRuntimeAuthorExecution, type RuntimeAuthorExecution } from './runtime-author.ts'
import {
  createRuntimeDependencies,
  createRuntimeStages,
  createRuntimeSourceAccess,
  waitRuntime,
  runtimeUnavailable,
  type LocalToolRuntimeInput,
  type RuntimeCompositionInput,
  type RuntimeEnvironment,
} from './runtime-composition.ts'
import { createRuntimeExecutor } from './runtime-executor.ts'
import { createMaintenanceEnvironment, publishRuntimeEnvironment } from './runtime-environments.ts'
import { publishRuntimeFacade } from './runtime-facade.ts'
import { publishRuntimeInstances } from './runtime-instances.ts'
import {
  createRuntimeRecords,
  publishRuntimeRecords,
  type RuntimeRecords,
} from './runtime-records.ts'
import {
  createLocalToolInstanceHost,
  createLocalToolInstanceIdentities,
  type LocalToolInstanceHost,
} from './instance-host.ts'
import type { DeliveryPosition } from './result-delivery.ts'
import { createLocalToolControlSubjects } from './control-subject-adapter.ts'

export type {
  CrossingBetween,
  CrossingLocal,
  LocalToolRuntimeInput,
} from './runtime-composition.ts'
export type { RuntimeAuthorExecution } from './runtime-author.ts'

function checkRuntimeInput(input: RuntimeCompositionInput): void {
  if (input.store.durability !== 'durable')
    throw new TypeError('The production Tool runtime requires a durable store.')
  for (const [key, value] of Object.entries({
    capacity: input.capacity,
    observersPerCall: input.observersPerCall,
    observerQueueFrames: input.observerQueueFrames,
    observerResidenceMs: input.observerResidenceMs,
  }))
    if (!Number.isSafeInteger(value) || value < 1)
      throw new TypeError(`${key}: expected a positive safe integer`)
  const rescan = input.recoveryRescanMs
  if (
    rescan !== undefined &&
    (!Number.isSafeInteger(rescan) || rescan < 1 || rescan > 2_147_483_647)
  )
    throw new TypeError('recoveryRescanMs: expected an integer from 1 to 2147483647')
}

export function createLocalToolRuntimePlugins(given: LocalToolRuntimeInput) {
  const lifetime = new AbortController()
  const resolveSource = createRuntimeSourceAccess({
    store: given.store,
    sources: given.sources,
    access: given.access,
    recovery: given.subjects,
  })
  const input: RuntimeCompositionInput = {
    ...given,
    controlSubjects: createLocalToolControlSubjects({
      ...given.subjects,
      store: given.store,
      qualify: request => given.access.guard.qualify(request),
      commitAttempts: given.configuration.ledgerCommitAttempts,
    }),
    resolveAccess: async wake =>
      (await waitRuntime(() => resolveSource(wake), lifetime.signal)) ??
      runtimeUnavailable('invocation-source'),
  }
  checkRuntimeInput(input)
  let environment: RuntimeEnvironment | null = null
  let records: RuntimeRecords | null = null
  let host: LocalToolInstanceHost<unknown> | null = null
  let executor: ReturnType<typeof createRuntimeExecutor> | null = null
  let retired = false
  const calls = executorCalls({ executor: () => executor, retired: () => retired })
  const maintenance = createMaintenanceEnvironment()
  let forwarding: ToolForwardRuntime<unknown> | undefined
  let programs: ToolProgramRuntime<unknown> | undefined
  const bodyUnavailable = (operation: string) =>
    Promise.resolve(
      fail({
        kind: 'unavailable' as const,
        operation,
        reason: 'The body writer records are unavailable.',
      }),
    )
  const authorExecution = createRuntimeAuthorExecution({
    ...input,
    bodyWrites: {
      begin: request =>
        records?.ledger.bodyWrites.begin(request) ?? bodyUnavailable(request.operation),
      append: request =>
        records?.ledger.bodyWrites.append(request) ?? bodyUnavailable(request.operation),
      seal: request =>
        records?.ledger.bodyWrites.seal(request) ?? bodyUnavailable(request.operation),
      inspect: request => records?.ledger.bodyWrites.inspect(request) ?? bodyUnavailable('inspect'),
    },
    finalPlanner: {
      planFinal: request =>
        records === null
          ? Promise.resolve(runtimeUnavailable('toolFinalPlanner'))
          : records.ledger.finalPlanner.planFinal(request),
    },
  })
  const stages = createRuntimeStages(input, () => environment)
  const receivers: { current: DeliveryPosition<unknown, ToolMessageContentBlock>['receiver'] } = {
    current: async () =>
      fail({
        kind: 'unavailable',
        dependency: 'toolRuntime',
        diagnostic: 'No original result receiver registry.',
      }),
  }
  const dependencies = (ctx: Context) => {
    if (records === null) throw new Error('Tool records are not ready.')
    return createRuntimeDependencies(ctx, input, stages, records, () => host, calls)
  }
  const close = async () => {
    retired = true
    forwarding = undefined
    programs = undefined
    lifetime.abort()
    const bodyClose = await authorExecution.close()
    await executor?.close()
    if ('failure' in bodyClose)
      throw new Error(
        `Tool body custody remains unresolved during retirement: ${bodyClose.failure.kind}`,
      )
  }
  const publicAuthorExecution: RuntimeAuthorExecution = {
    scope: authorExecution.scope,
    settle: authorExecution.settle,
  }
  return {
    authorExecution: publicAuthorExecution,
    forwarding: () => forwarding,
    programs: () => programs,
    children: () => (retired ? undefined : records?.children),
    async forwardedResult(request: Parameters<typeof input.sources.forwardedResult>[0]) {
      if (retired) return runtimeUnavailable('forwarded-result')
      const answer = await input.sources.forwardedResult(request)
      return retired ? runtimeUnavailable('forwarded-result') : answer
    },
    records: {
      name: 'local-tool-records',
      apply(ctx: Context) {
        records ??= createRuntimeRecords(input, stages, async wake => host?.schedule(wake))
        publishRuntimeRecords(ctx, records)
      },
    },
    instanceHost: {
      name: 'local-tool-instance-host',
      async apply(ctx: Context) {
        if (host !== null || retired)
          throw new Error('The Tool instance host cannot be reinstalled in this composition.')
        const created = await createLocalToolInstanceHost({
          identities: createLocalToolInstanceIdentities(),
          access: input.access.guard,
          resolveAccess: input.resolveAccess,
          capacity: input.capacity,
        })
        if ('failure' in created) throw new Error(`Tool instance host: ${created.failure.kind}`)
        host = created.ok
        const owned = host
        class InstanceHost extends ToolInstanceHostService<unknown> {
          install = owned.install
          schedule = owned.schedule
          publish = owned.publish
          withdraw = owned.withdraw
          directory = owned.directory
        }
        new InstanceHost(ctx)
      },
    },
    instances: {
      name: 'local-tool-instances',
      inject: ['toolPublicationAuthority'],
      apply(ctx: Context) {
        publishRuntimeInstances(ctx, input.access.guard)
      },
    },
    environments: {
      name: 'local-tool-environments',
      inject: { executionEnvironment: { caller: 'integrator' as const } },
      apply(ctx: Context) {
        const current = publishRuntimeEnvironment(ctx, input, maintenance.current)
        environment = current
        ctx.effect(() => () => {
          if (environment === current) environment = null
        })
      },
    },
    executor: {
      name: 'local-tool-executor',
      inject: ['toolCommands', 'toolInstanceHost', 'toolClock'],
      apply(ctx: Context) {
        if (executor !== null || retired)
          throw new Error('This Tool executor generation has retired.')
        const recovery = records?.ledger.recovery
        if (recovery === undefined) throw new Error('Tool records are not ready.')
        executor = createRuntimeExecutor({
          ctx,
          settings: input,
          dependencies: dependencies(ctx),
          resultDelivery: {
            read: request =>
              records === null || retired
                ? runtimeUnavailable('toolResultDelivery')
                : records.ledger.delivery.read(request),
          },
          receiver: consumer => receivers.current(consumer),
          recovery,
          instance: () => host?.instance ?? null,
          maintenance: maintenance.current,
        })
        ctx.effect(() => close)
      },
    },
    runtime: {
      name: 'local-tool-runtime',
      inject: ['toolCommands', 'toolReads'],
      apply(ctx: Context) {
        const current = dependencies(ctx)
        forwarding = createToolForwardRuntime(current, current.forwardSource)
        programs = createToolProgramRuntime(current, current.programSource)
        publishRuntimeFacade(ctx, input, current, receivers, () => host?.standing())
        ctx.effect(() => () => {
          forwarding = undefined
          programs = undefined
        })
      },
    },
    maintenance: maintenance.plugin,
    close,
    diagnostics: () => ({
      retired,
      pendingOutputCustody: authorExecution.pending(),
      retainedAuthorReturns: authorExecution.retainedReturns(),
      pendingBodyScopes: authorExecution.pendingBodyScopes(),
      executor: executor?.diagnostics() ?? null,
    }),
  }
}
