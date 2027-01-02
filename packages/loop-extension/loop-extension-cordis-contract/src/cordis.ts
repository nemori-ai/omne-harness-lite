import { type Context, type Plugin, Service } from '@deepseek-ai/cordis'
import { heldPoint } from '@omne-harness/assets'
import { declare, deployment, list, type Contract, type Scope } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type {
  BuiltinExtension,
  BuiltinExtensions,
  BuiltinLookup,
  EnabledExtensionsViews,
  ExtensionSources,
  RunLocations,
} from '@omne-harness/loop-extension-contract'

/**
 * The view of the extensions a tenant has enabled, as a service.
 *
 * @owner packages/loop-extension/loop-extension-cordis-contract
 */
export abstract class EnabledExtensionsViewsService<P>
  extends Service
  implements EnabledExtensionsViews<P>
{
  static readonly provide = 'loopExtensionViews'
  constructor(ctx: Context) {
    super(ctx, EnabledExtensionsViewsService.provide)
  }
  abstract read(
    ...args: Parameters<EnabledExtensionsViews<P>['read']>
  ): ReturnType<EnabledExtensionsViews<P>['read']>
  abstract named(
    ...args: Parameters<EnabledExtensionsViews<P>['named']>
  ): ReturnType<EnabledExtensionsViews<P>['named']>
}

export const loopExtensionViewsKey = EnabledExtensionsViewsService.provide

/** The scope the point is read in for the tenant whose call it is. */
export type ScopeOf = (tenant: Parameters<BuiltinExtensions['lookup']>[1]) => Scope

export const LOOP_EXTENSION_BUILTINS_POINT = 'loop-extension.builtins'

type BuiltinItem = Readonly<{ name: string; invoke: BuiltinExtension }>

const BUILTIN_EXAMPLE = [
  '{"point":"loop-extension.builtins","key":"notes-watch","module":"builtin.js","export":"builtin"}',
  'builtin.js:',
  'export function builtin() {',
  '  return {',
  '    name: "notes-watch",',
  '    invoke: async (input, signal, mode) => ({ kind: "output", value: { kind: "observed" } }),',
  '  }',
  '}',
].join('\n')

const builtinsContract: Contract = Object.freeze({
  name: LOOP_EXTENSION_BUILTINS_POINT,
  title: 'Loop 拓展件的内建实现',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the builtin name a loop extension declares',
  gives:
    'one call of an extension: its input with the ports of the caller on it, the signal and whether it is fresh or a replay',
  caller: Object.freeze({ argument: 0, field: 'principal' }),
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ name: 'string', invoke: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one built-in a loop may name',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name a loop writes to reach it; it is the key too',
        }),
        invoke: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'input', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'what the loop gets back where it named this built-in',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then a loop that names this built-in runs it; the run log tells what it gave back.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a name with two implementations is none: a call of an extension that names it answers unavailable, saying the two conflict',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'The builtin implementations of loop extensions, by name. Read in the scope of the tenant whose call it is; an implementation of the deployment is locked.',
  example: BUILTIN_EXAMPLE,
})

/**
 * The point of builtin implementations, as a service: what it is given is the deployment's, locked, an effect of the caller.
 *
 * @owner packages/loop-extension/loop-extension-cordis-contract
 */
export class BuiltinExtensionsService extends Service implements BuiltinExtensions {
  static readonly provide = 'loopExtensionBuiltins'
  private readonly tree: DynamisService
  private readonly scopeOf: ScopeOf
  constructor(ctx: Context, scopeOf: ScopeOf) {
    super(ctx, BuiltinExtensionsService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(builtinsContract)])
    this.scopeOf = scopeOf
  }

  register(name: string, invoke: BuiltinExtension): void {
    const { tree } = this
    const item: BuiltinItem = { name, invoke }
    this.ctx.effect(
      () =>
        tree.put(by => [
          {
            point: LOOP_EXTENSION_BUILTINS_POINT,
            key: name,
            id: '',
            scope: deployment,
            rank: 0,
            digest: `${name}@${by.fiber}#${by.generation}`,
            item,
            lock: true,
          },
        ]),
      'loopExtensionBuiltins.register',
    )
  }

  lookup(...[name, tenant]: Parameters<BuiltinExtensions['lookup']>): BuiltinLookup {
    const scope = this.scopeOf(tenant)
    const read = list<BuiltinItem>(this.tree.registry(), LOOP_EXTENSION_BUILTINS_POINT, name, scope)
    if (read.kind !== 'read') return { kind: 'unavailable' }
    if (read.conflicts.length > 0) return { kind: 'conflict' }
    const [one] = read.items
    return one === undefined
      ? { kind: 'absent' }
      : {
          kind: 'registered',
          invoke: one.entry.item.invoke,
          placedBy: one.entry.instance.fiber,
        }
  }
}

export const loopExtensionBuiltinsKey = BuiltinExtensionsService.provide

export const loopExtensionBuiltinsPlugin: Plugin.Object = {
  name: 'loop-extension-builtins',
  inject: [dynamisKey],
  apply(ctx: Context, config: Readonly<{ scopeOf: ScopeOf }>) {
    new BuiltinExtensionsService(ctx, config.scopeOf)
  },
}

/**
 * The port of the tenant sources, as a service. This group declares it; the assembly provides it.
 *
 * @owner packages/loop-extension/loop-extension-cordis-contract
 */
export abstract class ExtensionSourcesService<P> extends Service implements ExtensionSources<P> {
  static readonly provide = 'loopExtensionSources'
  constructor(ctx: Context) {
    super(ctx, ExtensionSourcesService.provide)
  }
  abstract of(...args: Parameters<ExtensionSources<P>['of']>): ReturnType<ExtensionSources<P>['of']>
}

export const loopExtensionSourcesKey = ExtensionSourcesService.provide

/**
 * The port of the run locations, as a service. This group declares it; the assembly provides it.
 *
 * @owner packages/loop-extension/loop-extension-cordis-contract
 */
export abstract class RunLocationsService<P> extends Service implements RunLocations<P> {
  static readonly provide = 'loopExtensionRunLocations'
  constructor(ctx: Context) {
    super(ctx, RunLocationsService.provide)
  }
  abstract of(...args: Parameters<RunLocations<P>['of']>): ReturnType<RunLocations<P>['of']>
}

export const loopExtensionRunLocationsKey = RunLocationsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    loopExtensionViews: EnabledExtensionsViewsService<unknown>
    loopExtensionBuiltins: BuiltinExtensionsService
    loopExtensionSources: ExtensionSourcesService<unknown>
    loopExtensionRunLocations: RunLocationsService<unknown>
  }
}

/** The point of the category: each layer's held extensions are its items. */
export const loopExtensionsPoint = heldPoint({
  name: 'loop-extension.extensions',
  key: 'the extension name',
  summary: 'The loop extensions each layer holds, by name.',
})
