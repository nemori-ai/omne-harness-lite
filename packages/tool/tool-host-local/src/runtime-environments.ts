import type { Context } from '@deepseek-ai/cordis'
import '@omne-harness/execution-environment-cordis-contract/cordis'
import {
  ToolEnvironmentService,
  toolMediaStoreKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import {
  createLocalExecutionEnvironment,
  createLocalEnvironmentPlanResolver,
} from './execution-environment.ts'
import type { ToolEnvironmentValue } from './author-environment.ts'
import { createOriginalCleanup, type Maintenance } from './recorded-resources.ts'
import type { LocalToolRuntimeInput, RuntimeEnvironment } from './runtime-composition.ts'

export function createMaintenanceEnvironment() {
  let current: Maintenance | null = null
  return {
    current: () => current,
    plugin: {
      name: 'local-tool-maintenance',
      inject: { executionEnvironment: { caller: 'maintainer' as const } },
      apply(ctx: Context) {
        const mounted = ctx.executionEnvironment
        current = mounted
        ctx.effect(() => () => {
          if (current === mounted) current = null
        })
      },
    },
  }
}

export function publishRuntimeEnvironment(
  ctx: Context,
  input: LocalToolRuntimeInput,
  maintenance: () => Maintenance | null,
): RuntimeEnvironment {
  const execution = ctx.executionEnvironment
  const plans = createLocalEnvironmentPlanResolver({
    ...input.environment.plan,
    execution,
    access: input.access.guard,
  })
  const environment = createLocalExecutionEnvironment({
    adoption: input.environment.adoption,
    execution,
    store: input.store,
    plans,
    naming: input.environment.naming,
    media: () => ctx.get(toolMediaStoreKey),
    ...(input.environment.reader === undefined ? {} : { reader: input.environment.reader }),
    ...(input.environment.seenFiles === undefined
      ? {}
      : { seenFiles: input.environment.seenFiles }),
    ...(input.environment.comparers === undefined
      ? {}
      : { comparers: input.environment.comparers }),
    cleanup: createOriginalCleanup({ settings: input, maintenance }),
    storage: {
      mode: 'production',
      commitAttempts: input.configuration.ledgerCommitAttempts,
    },
  })
  class Environments extends ToolEnvironmentService<unknown, ToolEnvironmentValue> {
    adoption = environment.adoption
    prepare = environment.prepare
    inspectPreparation = environment.inspectPreparation
    release = environment.release
    inspectRelease = environment.inspectRelease
  }
  new Environments(ctx)
  return environment
}
