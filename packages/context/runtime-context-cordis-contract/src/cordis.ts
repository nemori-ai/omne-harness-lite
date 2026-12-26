import { type Context, type Plugin, Service } from '@deepseek-ai/cordis'
import type {
  StaticContribution,
  StaticRegistration,
  StaticScopeHolder,
  ConsumerClass,
  ContextBlockKey,
  ReaderEligibilityHandoff,
  RuntimeContextOperations,
  RuntimeContextTrust,
  ScopeRef,
  ViewRevision,
} from '@omne-harness/runtime-context-contract'
import {
  counts,
  itemsOf,
  placeOf,
  registrationOf,
  withJudgedBindings,
  type TenantBlockItem,
} from './tenant-blocks.ts'
import {
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Scope,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { TenantId } from '@omne-harness/legal-identity'

type Operation<P, O extends keyof RuntimeContextOperations<P>> = {
  args: Parameters<RuntimeContextOperations<P>[O]>
  result: ReturnType<RuntimeContextOperations<P>[O]>
}
declare const operations: RuntimeContextOperations
type ProducerOperation<K extends ContextBlockKey> = {
  args: Parameters<typeof operations.registerProducer<K>>
  result: ReturnType<typeof operations.registerProducer<K>>
}

export type RuntimeContextIntercept = Readonly<{ consumer: ConsumerClass }>

/**
 * Construction input, not a Runtime Context capability: the trusted assembly provides the two
 * original ports in its own subtree. Subtree visibility is an assembly position, not
 * encapsulation. The object never enters plugin tree JSON or plugin configuration.
 * @owner packages/context/runtime-context-contract
 */
export abstract class RuntimeContextTrustService<P = unknown>
  extends Service
  implements RuntimeContextTrust<P>
{
  static readonly provide = 'runtimeContextTrust'
  constructor(ctx: Context) {
    super(ctx, RuntimeContextTrustService.provide)
  }
  abstract readonly authority: RuntimeContextTrust<P>['authority']
  abstract readonly bindings: RuntimeContextTrust<P>['bindings']
}
export const runtimeContextTrustKey = RuntimeContextTrustService.provide

/** @owner packages/context/runtime-context-contract */
export abstract class RuntimeContextService<P = unknown>
  extends Service<RuntimeContextIntercept>
  implements RuntimeContextOperations<P>
{
  static readonly provide = 'runtimeContext'
  constructor(ctx: Context) {
    super(ctx, RuntimeContextService.provide)
  }
  abstract registerProducer<K extends ContextBlockKey>(
    ...args: ProducerOperation<K>['args']
  ): ProducerOperation<K>['result']
  abstract prepareRegistration(
    ...args: Operation<P, 'prepareRegistration'>['args']
  ): Operation<P, 'prepareRegistration'>['result']
  abstract issueEligibility(
    ...args: Operation<P, 'issueEligibility'>['args']
  ): Operation<P, 'issueEligibility'>['result']
  abstract revokeEligibility(
    ...args: Operation<P, 'revokeEligibility'>['args']
  ): Operation<P, 'revokeEligibility'>['result']
  abstract applyCommit(
    ...args: Operation<P, 'applyCommit'>['args']
  ): Operation<P, 'applyCommit'>['result']
  abstract beginReplay(
    ...args: Operation<P, 'beginReplay'>['args']
  ): Operation<P, 'beginReplay'>['result']
  abstract finishReplay(
    ...args: Operation<P, 'finishReplay'>['args']
  ): Operation<P, 'finishReplay'>['result']
  abstract letGo(...args: Operation<P, 'letGo'>['args']): Operation<P, 'letGo'>['result']
  abstract bind(...args: Operation<P, 'bind'>['args']): Operation<P, 'bind'>['result']
}
export const runtimeContextKey = RuntimeContextService.provide

/**
 * The handoff of a reader eligibility id from the scope holder to the party that builds a reader.
 * The scope holder's adapter provides a subclass and answers by its own policy. The key is a
 * delivery path, not access control: the handoff grants no read, and every read checks the
 * eligibility (RC-03).
 * @owner packages/context/runtime-context-contract
 */
export abstract class RuntimeContextReaderEligibilityService<P = unknown>
  extends Service
  implements ReaderEligibilityHandoff<P>
{
  static readonly provide = 'runtimeContextReaderEligibility'
  constructor(ctx: Context) {
    super(ctx, RuntimeContextReaderEligibilityService.provide)
  }
  abstract current(
    ...args: Parameters<ReaderEligibilityHandoff<P>['current']>
  ): ReturnType<ReaderEligibilityHandoff<P>['current']>
}
export const runtimeContextReaderEligibilityKey = RuntimeContextReaderEligibilityService.provide

export const TENANT_BLOCKS_POINT = 'runtime-context.tenant-blocks'

export const TENANT_BLOCKS_EXAMPLE = [
  '{"point":"runtime-context.tenant-blocks","key":"notes.count","module":"block.js","export":"block"}',
  'block.js:',
  'const any = { "~standard": { version: 1, vendor: "notes", validate: value => ({ value }) } }',
  'const declaration = { key: "notes.count", kind: "supplied", schema: any, consumers: ["coordinator"], required: false,',
  '  disclosure: "plain", carriesPrevious: false, volatility: "per-read", recovery: "reread" }',
  'export function block() {',
  '  return { kind: "block", block: { declaration, supply: async () => ({ kind: "value", value: 3 }) } }',
  '}',
].join('\n')

const tenantBlocksContract: Contract = Object.freeze({
  name: TENANT_BLOCKS_POINT,
  title: '租户级作用域的块',
  tree: 'server',
  arity: 'keyed-list',
  keyFrom: null,
  key: 'the key of the block; a need binding is a second id under it, need:<name>',
  gives: 'when a block is read: the scope, the tenant and the principal that reads',
  item: Object.freeze({
    kind: 'pure',
    fields: Object.freeze({ kind: 'string' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one block of what a tenant knows, for whoever reads the runtime context',
      fields: Object.freeze({
        kind: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'which block this is; it is the key too',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then start a run: the block is in the context the request is built from, under this name.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a block declared twice differently is left out with its bindings; a reader that needs it finds it missing, never empty',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'The blocks of the tenant-level scope and the needs bound to them. Read in the scope of the tenant whose scope is ensured; a block of the deployment is locked.',
  example: TENANT_BLOCKS_EXAMPLE,
})

/**
 * The registration surface `runtime-context.tenant-blocks`: the owner of a block contributes its
 * declaration, a reader contributes its need bindings. The holder of the tenant-level scope takes
 * the content at each ensure, read for that tenant. A contribution grants nothing: no eligibility.
 * @owner packages/context/runtime-context-contract
 */
export class RuntimeContextTenantBlocksService extends Service {
  static readonly provide = 'runtimeContextTenantBlocks'
  protected readonly tree: DynamisService
  private readonly scopeOf: (tenant: TenantId) => Scope
  constructor(ctx: Context, scopeOf: (tenant: TenantId) => Scope) {
    super(ctx, RuntimeContextTenantBlocksService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(tenantBlocksContract)])
    this.scopeOf = scopeOf
  }

  /** Each block and binding goes on the point for the whole deployment, locked, an effect of the caller (IC-13). */
  register(contribution: StaticContribution): void {
    const { tree } = this
    const items = itemsOf(contribution)
    const entries = (): Entry[] =>
      items.map(item => {
        const { key, id, digest } = placeOf(item)
        return {
          point: TENANT_BLOCKS_POINT,
          key,
          id,
          scope: deployment,
          rank: 0,
          digest,
          item,
          lock: true,
        }
      })
    this.ctx.effect(() => tree.put(entries), 'runtimeContextTenantBlocks.register')
  }

  current(tenant: TenantId): StaticRegistration {
    const listing = list<TenantBlockItem>(
      this.tree.registry(),
      TENANT_BLOCKS_POINT,
      null,
      this.scopeOf(tenant),
    )
    if (listing.kind !== 'read') return { blocks: [], needs: [] }
    const blocks = listing.conflicts.flatMap(each => each.filter(entry => entry.id === ''))
    const conflicting = new Set(blocks.map(entry => entry.key as ContextBlockKey))
    const counted = listing.items.flatMap(({ entry }) => (counts(entry) ? [entry] : []))
    return withJudgedBindings(
      registrationOf(
        counted.map(entry => entry.item),
        conflicting,
      ),
      counted,
    )
  }
}
export const runtimeContextTenantBlocksKey = RuntimeContextTenantBlocksService.provide

export const runtimeContextTenantBlocksPlugin: Plugin.Object = {
  name: 'runtime-context-tenant-blocks',
  inject: [dynamisKey],
  apply(ctx: Context, config: Readonly<{ scopeOf: (tenant: TenantId) => Scope }>) {
    new RuntimeContextTenantBlocksService(ctx, config.scopeOf)
  },
}

/**
 * The holder of the tenant-level scope: the only source of its registrations and of the reader
 * eligibilities in it (CX-45). The key is a delivery path, not access control.
 * @owner packages/context/runtime-context-contract
 */
export abstract class RuntimeContextTenantScopeService<P = unknown>
  extends Service
  implements StaticScopeHolder<P>
{
  static readonly provide = 'runtimeContextTenantScope'
  constructor(ctx: Context) {
    super(ctx, RuntimeContextTenantScopeService.provide)
  }
  abstract scopeOf(...args: Parameters<StaticScopeHolder<P>['scopeOf']>): ScopeRef
  abstract ensure(
    ...args: Parameters<StaticScopeHolder<P>['ensure']>
  ): ReturnType<StaticScopeHolder<P>['ensure']>
  abstract issue(
    ...args: Parameters<StaticScopeHolder<P>['issue']>
  ): ReturnType<StaticScopeHolder<P>['issue']>
  abstract read(
    ...args: Parameters<StaticScopeHolder<P>['read']>
  ): ReturnType<StaticScopeHolder<P>['read']>
}
export const runtimeContextTenantScopeKey = RuntimeContextTenantScopeService.provide

// oxlint-disable-next-line typescript/prefer-as-const -- A fixed exported type preserves the computed augmentation during instrumented declaration emit.
export const runtimeContextScopeKey: 'scope' = 'scope'
export type RuntimeContextChangedPayload = Readonly<{ scope: ScopeRef; revision: ViewRevision }>

declare module '@deepseek-ai/cordis' {
  interface Context {
    runtimeContext: RuntimeContextService<unknown>
    runtimeContextTrust: RuntimeContextTrustService<unknown>
    runtimeContextReaderEligibility: RuntimeContextReaderEligibilityService<unknown>
    runtimeContextTenantBlocks: RuntimeContextTenantBlocksService
    runtimeContextTenantScope: RuntimeContextTenantScopeService<unknown>
    [runtimeContextScopeKey]?: ScopeRef
  }
  interface Events {
    /**
     * Wake-up only. Read facts through a bound reader. Listeners are synchronous.
     * @mode emit
     * @param scope the scope whose projection changed
     * @param revision the resulting view revision
     */
    'runtime-context-cordis-contract/changed'(scope: ScopeRef, revision: ViewRevision): void
  }
}
