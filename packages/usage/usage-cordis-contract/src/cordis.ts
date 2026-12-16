import { Service, type Context as CordisContext } from '@deepseek-ai/cordis'
import {
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Instance,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { Usage, UsageSessionScope, UsageSource } from '@omne-harness/usage-contract'
import type { SourcesNow, UsageSources } from './index.ts'

/** @owner packages/usage/usage-cordis-contract */
export abstract class UsageService<P> extends Service implements Usage<P> {
  static readonly provide = 'usage'

  constructor(ctx: CordisContext) {
    super(ctx, UsageService.provide)
  }

  abstract readonly query: Usage<P>['query']
  abstract readonly records: Usage<P>['records']
  abstract readonly occupancy: Usage<P>['occupancy']
}
export const usageKey = UsageService.provide

export const USAGE_SOURCES_POINT = 'usage.sources'
const SHARED_NAME = 'two sources share this name'

const USAGE_SOURCE_EXAMPLE = [
  '{ "point": "usage.sources", "key": "meter", "module": "usage.js", "export": "source" }',
  'usage.js:',
  'export const source = () => ({',
  '  name: "meter",',
  '  limits: { back: "30d", atOnce: 500 },',
  '  list: async query => ({ entries: [] }),',
  '})',
].join('\n')

const sourcesContract: Contract = Object.freeze({
  name: USAGE_SOURCES_POINT,
  title: '用量的来源',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the source',
  gives:
    'one page of usage facts: the tenant, the range, the consumers, the position and the access',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ name: 'string', limits: 'object', list: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one place the usage of a tenant is read from',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name a query writes to read it; it is the key too',
        }),
        limits: Object.freeze({
          shape: Object.freeze({ kind: 'json' }),
          says: 'how far back it answers and how much it gives at once',
        }),
        list: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'query', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'the usage it has for this tenant over the span asked',
        }),
      }),
    } as const),
  }),
  trial: 'Publish it, then Usage read: what this source lists is in the answer under its name.',
  resolve: 'conflict',
  binding: 'run',
  onError: 'a name with two sources is no source: a query neither reads it nor names it',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  scopes: Object.freeze({
    only: 'deployment',
    why: 'judges-or-records',
    note: 'A source says how much was used; a tenant cannot put what its own usage is counted from.',
  }),
  summary: 'The sources a usage query reads, one per name. Read for the whole deployment.',
  example: USAGE_SOURCE_EXAMPLE,
})

/** @owner packages/usage/usage-cordis-contract
 * The point `usage.sources`: a source is put for the whole deployment as an effect of the caller. */
export class UsageSourcesService<P> extends Service implements UsageSources<P> {
  static readonly provide = 'usageSources'
  static readonly inject = [dynamisKey]
  private readonly tree: DynamisService

  constructor(ctx: CordisContext) {
    super(ctx, UsageSourcesService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(sourcesContract)])
  }

  register(source: UsageSource<P>): void {
    const { tree } = this
    const key = source.name
    const placed = (by: Instance): Entry => ({
      point: USAGE_SOURCES_POINT,
      key,
      id: '',
      scope: deployment,
      rank: 0,
      digest: `${key}@${by.fiber}#${by.generation}`,
      item: source,
    })
    this.ctx.effect(() => tree.put(by => [placed(by)]), `usage source ${key}`)
  }

  current(): SourcesNow<P> {
    const listing = list<UsageSource<P>>(
      this.tree.registry(),
      USAGE_SOURCES_POINT,
      null,
      deployment,
    )
    if (listing.kind !== 'read')
      return { kind: 'unreadable', what: USAGE_SOURCES_POINT, why: 'the sources cannot be read' }
    const [shared] = listing.conflicts
    if (shared?.[0] !== undefined)
      return { kind: 'unreadable', what: shared[0].key, why: SHARED_NAME }
    return { kind: 'read', sources: listing.items.map(({ entry }) => entry.item) }
  }
}
export const usageSourcesKey = UsageSourcesService.provide

/** @owner packages/usage/usage-cordis-contract */
export abstract class UsageSessionScopeService<P> extends Service implements UsageSessionScope<P> {
  static readonly provide = 'usageSessionScope'

  constructor(ctx: CordisContext) {
    super(ctx, UsageSessionScopeService.provide)
  }

  abstract readonly resolve: UsageSessionScope<P>['resolve']
}
export const usageSessionScopeKey = UsageSessionScopeService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    usage: UsageService<unknown>
    usageSources: UsageSourcesService<unknown>
    usageSessionScope: UsageSessionScopeService<unknown>
  }
}
