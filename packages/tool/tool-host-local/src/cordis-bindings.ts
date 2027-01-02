import { AsyncLocalStorage } from 'node:async_hooks'
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail } from '@omne-harness/operation-result'
import { close, createSchemaProvider, type SchemaBudget } from '@omne-harness/schema-provider'
import { declare, deployment, list, type Scope } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { Access, ReleaseDetailPolicy } from '@omne-harness/tool-contract'
import type { ToolBindingKey } from '@omne-harness/tool-contract/provider'
import {
  TOOL_BINDINGS_POINT,
  ToolBindingsService,
  ToolCatalogService,
  ToolReleaseDetailsService,
  toolEntrySourcesKey,
  type ToolContributionAuthority,
  type ToolEntrySourcesService,
  toolBindingsContract,
} from '@omne-harness/tool-cordis-contract/cordis'
import { createLocalToolBindingRegistry, type ToolBindingHolding } from './bindings.ts'
import { createLocalToolCatalog, type LocalToolCatalogInput } from './catalog.ts'
import { createLocalToolBindings, type LocalToolBindingsInput } from './executor-binding.ts'
import { captureToolCaller, checkEmptyToolConfig } from './cordis-host.ts'
import {
  createLocalEntrySources,
  type LocalEntrySourcesInput,
  type LocalToolSourcedEntries,
} from './entry-sources.ts'
import { createLocalArgumentsCheck, type ArgumentsCheck } from './program-calls.ts'
import { createLocalReleaseDetails, type ReleaseDetailAttach } from './release-details.ts'

const RELEASE_DETAIL_SCHEMA_BUDGET: SchemaBudget = Object.freeze({
  maxSnapshots: 16,
  maxConstructDepth: 40,
  maxConstructNodes: 400,
  failureBackoffMs: 50,
  maxAttempts: 3,
})

export type LocalToolBindingsPluginInput<P, E, B extends ContentBlock> = Omit<
  LocalToolBindingsInput<P, E, B>,
  'registry' | 'catalog'
> &
  Pick<LocalToolCatalogInput<P>, 'availability' | 'view' | 'search'> &
  Readonly<{
    /** Given, the entries of the sources on `tool.entry-sources` join the catalog and can be called. */
    entrySources?: Pick<LocalEntrySourcesInput<P, B>, 'codec' | 'policy'> &
      Readonly<{ scope(access: Access<P>): Scope }>
    releaseDetails?: Readonly<{
      policy?: ReleaseDetailPolicy
      schemas?: SchemaBudget
      attach?: ReleaseDetailAttach<P>
    }>
  }>

/** The bindings service of this host: it also reads the arguments of a call before anybody is asked about it. */
export type LocalToolBindingsService<P, E, B extends ContentBlock> = ToolBindingsService<P, B, E> &
  Readonly<{
    programArguments: ArgumentsCheck<P>
    sourcedEntry: LocalToolSourcedEntries<P>['entry']
    lookAtSource: LocalToolSourcedEntries<P>['look']
  }>

function entrySourcesOf<P, E, B extends ContentBlock>(
  ctx: Context,
  given: LocalToolBindingsPluginInput<P, E, B>['entrySources'],
  live: () => boolean,
) {
  if (given === undefined) return null
  const point = () => ctx.get(toolEntrySourcesKey) as ToolEntrySourcesService<P, B> | undefined
  return createLocalEntrySources<P, E, B>({
    codec: given.codec,
    ...(given.policy === undefined ? {} : { policy: given.policy }),
    sources: access => (live() ? (point()?.sources(given.scope(access)) ?? []) : []),
    hold: prefix => point()?.hold(prefix) ?? (() => {}),
  })
}

function sourcedEntryOf<P>(
  live: () => boolean,
  entries: LocalToolSourcedEntries<P> | null,
): LocalToolSourcedEntries<P>['entry'] {
  return (access, name) =>
    !live()
      ? Promise.resolve('its source cannot be read now (the tool bindings are retired)')
      : entries === null
        ? Promise.resolve('no source of tool entries claims it now')
        : entries.entry(access, name)
}

const sourceLookOf =
  <P>(
    live: () => boolean,
    entries: LocalToolSourcedEntries<P> | null,
  ): LocalToolSourcedEntries<P>['look'] =>
  (access, name) =>
    live() && entries !== null
      ? entries.look(access, name)
      : Promise.resolve({ kind: 'unread', why: 'no source of tool entries is in service here' })

export type LocalToolBindingsPlugin<P, E, B extends ContentBlock> = {
  new (ctx: Context, config?: Readonly<Record<string, never>>): LocalToolBindingsService<P, E, B>
  readonly inject: ['toolContributionAuthority', 'dynamis']
  readonly provide: 'toolBindings'
}

type Caller = Readonly<{ fiber: string; tree: DynamisService }>
type Change = 'registered' | 'draining' | 'released'
const INJECT: ['toolContributionAuthority', 'dynamis'] = ['toolContributionAuthority', 'dynamis']

/** The rows on the point `tool.bindings`, each put as the caller of its registration. */
function bindingsOn(tree: DynamisService, caller: () => Caller | undefined): ToolBindingHolding {
  tree.put([declare(toolBindingsContract)])
  return {
    hold: (key, digest, item) => {
      const by = caller()
      if (by === undefined) throw new Error('a binding row is held outside a registration')
      const entry = { point: TOOL_BINDINGS_POINT, key, id: '', scope: deployment, rank: 0 }
      return by.tree.put([{ ...entry, digest, item }])
    },
    current: () => {
      const read = list<object>(tree.registry(), TOOL_BINDINGS_POINT, null, deployment)
      return read.kind === 'read' ? read.items.map(({ entry }) => entry.item) : []
    },
  }
}

const announcer = (ctx: Context) => (key: ToolBindingKey, change: Change) =>
  void ctx.parallel('tool-cordis-contract/binding-changed', key, change).catch(() => {})

const told = <T extends object>(outcome: T, tell: () => void): T => {
  if (!('failure' in outcome)) tell()
  return outcome
}

export function createLocalToolBindingsPlugin<P, E, B extends ContentBlock>(
  input: LocalToolBindingsPluginInput<P, E, B>,
): LocalToolBindingsPlugin<P, E, B> {
  return class LocalToolBindings extends ToolBindingsService<P, B, E> {
    static readonly inject = INJECT
    private readonly callers = new AsyncLocalStorage<Caller>()
    private readonly tree: DynamisService
    private readonly registry
    private readonly live: () => boolean
    readonly snapshot: ToolBindingsService<P, B, E>['snapshot']
    readonly pins: ToolBindingsService<P, B, E>['pins']
    readonly close: ToolBindingsService<P, B, E>['close']
    readonly reopen: ToolBindingsService<P, B, E>['reopen']
    readonly drain: ToolBindingsService<P, B, E>['drain']
    readonly inspect: ToolBindingsService<P, B, E>['inspect']
    readonly resolve: ToolBindingsService<P, B, E>['resolve']
    readonly recover: ToolBindingsService<P, B, E>['recover']
    readonly forget: ToolBindingsService<P, B, E>['forget']
    readonly programArguments: ArgumentsCheck<P>
    readonly sourcedEntry: LocalToolSourcedEntries<P>['entry']
    readonly lookAtSource: LocalToolSourcedEntries<P>['look']
    private readonly changed: (key: ToolBindingKey, change: Change) => void

    constructor(ctx: Context, config?: Readonly<Record<string, never>>) {
      checkEmptyToolConfig(config)
      super(ctx)
      let retired = false
      const live = (this.live = () => !retired && (ctx.fiber.state === 1 || ctx.fiber.state === 2))
      ctx.effect(() => () => {
        retired = true
      })
      const verifier = ctx.toolContributionAuthority as ToolContributionAuthority<P>
      const tree = (this.tree = ctx.get(dynamisKey) as DynamisService)
      const registered = (this.registry = createLocalToolBindingRegistry<P, E, B>({
        verifier,
        fiber: () => this.callers.getStore()?.fiber ?? null,
        holding: bindingsOn(tree, () => this.callers.getStore()),
      }))
      const changed = (this.changed = announcer(ctx))
      const sourced = entrySourcesOf<P, E, B>(ctx, input.entrySources, live)
      const registry = sourced === null ? registered : sourced.registry(registered)
      this.sourcedEntry = sourcedEntryOf(live, sourced?.entries ?? null)
      this.lookAtSource = sourceLookOf(live, sourced?.entries ?? null)
      const unavailable = () =>
        fail({
          kind: 'unavailable' as const,
          dependency: 'toolBindings',
          diagnostic: 'binding provider retired',
        })
      this.snapshot = scope => (this.live() ? registry.snapshot(scope) : unavailable())
      const unknownKey = () => fail({ kind: 'unknown-key' as const })
      this.pins = key => (this.live() ? registry.pins(key) : unknownKey())
      this.close = key =>
        this.live() ? told(registry.close(key), () => changed(key, 'draining')) : unknownKey()
      this.reopen = key => (this.live() ? registry.reopen(key) : unknownKey())
      this.drain = key => (this.live() ? registry.drain(key) : unknownKey())
      this.programArguments = createLocalArgumentsCheck<P, E, B>(() =>
        live() ? registry : undefined,
      )
      const catalog = createLocalToolCatalog({
        registry,
        availability: input.availability,
        view: input.view,
        search: input.search,
        sources: sourced?.entries ?? null,
      })
      class Catalog extends ToolCatalogService<P> {
        readonly inspect: ToolCatalogService<P>['inspect'] = async request => {
          if (!live()) return unavailable()
          const answer = await catalog.inspect(request)
          return live() ? answer : unavailable()
        }
        readonly inspectEach: ToolCatalogService<P>['inspectEach'] = async request => {
          if (!live()) return unavailable()
          const answer = await catalog.inspectEach(request)
          return live() ? answer : unavailable()
        }
        readonly usage: ToolCatalogService<P>['usage'] = async request => {
          if (!live()) return unavailable()
          const answer = await catalog.usage(request)
          return live() ? answer : unavailable()
        }
        readonly search: ToolCatalogService<P>['search'] = async request => {
          if (!live()) return unavailable()
          const answer = await catalog.search(request)
          return live() ? answer : unavailable()
        }
      }
      const exposed = new Catalog(ctx)
      const schemas = createSchemaProvider(
        input.releaseDetails?.schemas ?? RELEASE_DETAIL_SCHEMA_BUDGET,
      )
      ctx.effect(() => () => close(schemas), 'toolReleaseDetails.schemas')
      const details = createLocalReleaseDetails<P, E, B>({
        registry: () => (live() ? registry : undefined),
        provider: schemas,
        ...(input.releaseDetails?.policy === undefined
          ? {}
          : { policy: input.releaseDetails.policy }),
        ...(input.releaseDetails?.attach === undefined
          ? {}
          : { attach: input.releaseDetails.attach }),
      })
      class ReleaseDetails extends ToolReleaseDetailsService<P> {
        readonly describe = details.describe
        override readonly target = details.target
      }
      new ReleaseDetails(ctx)
      const bindings = createLocalToolBindings({ ...input, registry, catalog: exposed })
      this.inspect = exposed.inspect
      this.resolve = request =>
        live() ? bindings.resolve(request) : Promise.resolve(unavailable())
      this.recover = request =>
        live() ? bindings.recover(request) : Promise.resolve(unavailable())
      this.forget = bindings.forget
    }

    readonly register: ToolBindingsService<P, B, E>['register'] = function (
      this: LocalToolBindings,
      request,
    ) {
      const caller = this.ctx
      const uid = caller.fiber.uid
      if (!this.live() || uid === null || !captureToolCaller(caller)())
        return fail({ kind: 'unavailable', diagnostic: 'binding provider or caller retired' })
      const fiber = String(uid)
      // Read from `this`, not captured: Cordis gives the caller its own view, so a row is put as the caller.
      const { tree } = this
      return this.callers.run({ fiber, tree }, () => {
        const contribution = this.registry.register(request)
        if ('failure' in contribution) return contribution
        this.changed(contribution.ok.key, 'registered')
        caller.effect(
          () => () => {
            if (contribution.ok.release().removed) this.changed(contribution.ok.key, 'released')
            if (caller.fiber.uid === null) this.registry.retire(fiber)
          },
          'toolBindings.register',
        )
        return contribution
      })
    }
  }
}
