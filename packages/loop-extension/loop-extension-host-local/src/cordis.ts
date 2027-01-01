import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ExtensionImplementations } from '@omne-harness/agent-contract'
import { ExtensionImplementationsService } from '@omne-harness/agent-cordis-contract/cordis'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import { definePlugin, type StandardSchema } from '@omne-harness/kernel-basis/cordis'
import type {
  BuiltinExtensions,
  EnabledExtensionsViews,
  ExtensionSources,
} from '@omne-harness/loop-extension-contract'
import {
  EnabledExtensionsViewsService,
  loopExtensionBuiltinsKey,
  loopExtensionRunLocationsKey,
  loopExtensionSourcesKey,
} from '@omne-harness/loop-extension-cordis-contract/cordis'
export { loopExtensionCategoryPlugin } from './category.ts'
import { createCommandHost } from './commands.ts'
import { createExtensionImplementations } from './implementations.ts'
import { createEnabledExtensionsViews } from './views.ts'

export type LoopExtensionHostConfig = Readonly<{
  /** With these three the host runs command implementations; without them it runs builtin ones only. */
  commands?: Readonly<{
    interpreters: Readonly<Record<string, string>>
    env: Readonly<Record<string, string>>
    stateDirectory: string
  }>
}>

const texts = (value: unknown): value is Readonly<Record<string, string>> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every(item => typeof item === 'string')

function judgeConfig(value: unknown): LoopExtensionHostConfig | string {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) return 'configuration is not an object'
  const fields = Reflect.ownKeys(value)
  if (fields.some(field => field !== 'commands')) return 'configuration accepts only `commands`'
  const commands: unknown = Reflect.get(value, 'commands')
  if (commands === undefined) return {}
  if (typeof commands !== 'object' || commands === null) return 'commands: not an object'
  const { interpreters, env, stateDirectory } = commands as Record<string, unknown>
  if (!texts(interpreters)) return 'commands.interpreters: not a table of paths'
  if (!Object.values(interpreters).every(path => isAbsolute(path)))
    return 'commands.interpreters: a path is not absolute'
  if (!texts(env)) return 'commands.env: not a table of texts'
  if (typeof stateDirectory !== 'string' || !isAbsolute(stateDirectory))
    return 'commands.stateDirectory: not an absolute path'
  return { commands: { interpreters, env, stateDirectory } }
}

const hostConfig: StandardSchema<LoopExtensionHostConfig> = {
  '~standard': {
    version: 1,
    vendor: 'omne-harness',
    validate(value: unknown) {
      const judged = judgeConfig(value)
      return typeof judged === 'string' ? { issues: [{ message: judged }] } : { value: judged }
    },
  },
}

class HostViews extends EnabledExtensionsViewsService<unknown> {
  private readonly views: EnabledExtensionsViews<unknown>
  constructor(ctx: Context, views: EnabledExtensionsViews<unknown>) {
    super(ctx)
    this.views = views
  }
  read(...args: Parameters<EnabledExtensionsViews<unknown>['read']>) {
    return this.views.read(...args)
  }
  named(...args: Parameters<EnabledExtensionsViews<unknown>['named']>) {
    return this.views.named(...args)
  }
}

class HostImplementations extends ExtensionImplementationsService<unknown> {
  readonly resolve: ExtensionImplementations<unknown>['resolve']
  constructor(ctx: Context, implementations: ExtensionImplementations<unknown>) {
    super(ctx)
    this.resolve = input => implementations.resolve(input)
  }
}

// The sources and the builtins are asked for on every call: while the assembly does not provide them, they are away.
function sourcesOf(ctx: Context): ExtensionSources<unknown> {
  return { of: async access => ctx.get(loopExtensionSourcesKey)?.of(access) }
}

function builtinsOf(ctx: Context): Pick<BuiltinExtensions, 'lookup'> {
  return {
    lookup: (name, tenant) =>
      ctx.get(loopExtensionBuiltinsKey)?.lookup(name, tenant) ?? { kind: 'unavailable' },
  }
}

function commandHostOf(
  ctx: Context,
  sources: ExtensionSources<unknown>,
  config: LoopExtensionHostConfig,
) {
  if (config.commands === undefined) return undefined
  const { interpreters, env, stateDirectory } = config.commands
  return createCommandHost<unknown>({
    sources,
    interpreters,
    env,
    directory: stateDirectory,
    locations: {
      of: async input =>
        (await ctx.get(loopExtensionRunLocationsKey)?.of(input)) ?? { kind: 'unavailable' },
    },
    environment: () =>
      ctx.intercept(executionEnvironmentKey, { caller: 'integrator' }).get(executionEnvironmentKey),
  })
}

export const loopExtensionPlugin = definePlugin({
  name: 'loop-extension',
  Config: hostConfig,
  apply(ctx: Context, config: LoopExtensionHostConfig = {}) {
    const sources = sourcesOf(ctx)
    const views = createEnabledExtensionsViews({ sources, builtins: builtinsOf(ctx) })
    const commands = commandHostOf(ctx, sources, config)
    new HostViews(ctx, views)
    new HostImplementations(
      ctx,
      createExtensionImplementations({
        sources,
        builtins: builtinsOf(ctx),
        ...(commands === undefined ? {} : { commands: commands.implementations }),
      }),
    )
    ctx.effect(() => async () => {
      views.close()
      await commands?.close()
    })
  },
})
