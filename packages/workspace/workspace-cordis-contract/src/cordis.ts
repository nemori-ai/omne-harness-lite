import { Service, type Context, type Plugin } from '@deepseek-ai/cordis'
import { declare, deployment, list, type Contract, type Scope } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type {
  ManagementType,
  WorkspaceCatalog,
  WorkspaceGovernance,
  WorkspaceInstances,
  WorkspaceSources,
} from '@omne-harness/workspace-contract'

/** @owner packages/workspace/workspace-cordis-contract */
export abstract class WorkspaceGovernanceService
  extends Service
  implements WorkspaceGovernance<unknown>
{
  static readonly provide = 'workspaceGovernance'

  constructor(ctx: Context) {
    super(ctx, WorkspaceGovernanceService.provide)
  }

  abstract readonly register: WorkspaceGovernance<unknown>['register']
  abstract readonly grantParticipation: WorkspaceGovernance<unknown>['grantParticipation']
  abstract readonly grantAdmin: WorkspaceGovernance<unknown>['grantAdmin']
  abstract readonly revokeAdmin: WorkspaceGovernance<unknown>['revokeAdmin']
  abstract readonly remove: WorkspaceGovernance<unknown>['remove']
  abstract readonly leave: WorkspaceGovernance<unknown>['leave']
  abstract readonly destroy: WorkspaceGovernance<unknown>['destroy']
  abstract readonly operation: WorkspaceGovernance<unknown>['operation']
}
export const workspaceGovernanceKey = WorkspaceGovernanceService.provide

/** @owner packages/workspace/workspace-cordis-contract */
export abstract class WorkspaceInstancesService
  extends Service
  implements WorkspaceInstances<unknown>
{
  static readonly provide = 'workspaceInstances'

  constructor(ctx: Context) {
    super(ctx, WorkspaceInstancesService.provide)
  }

  abstract readonly associate: WorkspaceInstances<unknown>['associate']
  abstract readonly dissociate: WorkspaceInstances<unknown>['dissociate']
  abstract readonly verify: WorkspaceInstances<unknown>['verify']
  abstract readonly locate: WorkspaceInstances<unknown>['locate']
  abstract readonly claim: WorkspaceInstances<unknown>['claim']
}
export const workspaceInstancesKey = WorkspaceInstancesService.provide

/** @owner packages/workspace/workspace-cordis-contract */
export abstract class WorkspaceCatalogService extends Service implements WorkspaceCatalog<unknown> {
  static readonly provide = 'workspaceCatalog'

  constructor(ctx: Context) {
    super(ctx, WorkspaceCatalogService.provide)
  }

  abstract readonly list: WorkspaceCatalog<unknown>['list']
  abstract readonly describe: WorkspaceCatalog<unknown>['describe']
}
export const workspaceCatalogKey = WorkspaceCatalogService.provide

/** @owner packages/workspace/workspace-cordis-contract */
export abstract class WorkspaceSourcesService extends Service implements WorkspaceSources<unknown> {
  static readonly provide = 'workspaceSources'

  constructor(ctx: Context) {
    super(ctx, WorkspaceSourcesService.provide)
  }

  abstract readonly adopt: WorkspaceSources<unknown>['adopt']
  abstract readonly adopted: WorkspaceSources<unknown>['adopted']
  abstract readonly open: WorkspaceSources<unknown>['open']
}
export const workspaceSourcesKey = WorkspaceSourcesService.provide

type TenantId = Parameters<WorkspaceCatalog<unknown>['list']>[0]['tenant']

/** The scope the point is read in for the tenant who asks. */
export type ScopeOf = (tenant: TenantId) => Scope

export const WORKSPACE_TYPES_POINT = 'workspace.types'

const TYPE_EXAMPLE = [
  '{"point":"workspace.types","key":"notes","module":"type.js","export":"type"}',
  'type.js:',
  'export function type() {',
  '  return {',
  '    name: "notes",',
  '    extends: null,',
  '    recognise: async address => ({ refused: "not-notes" }),',
  '    admits: (existing, candidate) => ({ kind: "refused", reason: "one-copy" }),',
  '    inspect: async material => ({ unavailable: "notes-are-not-read" }),',
  '  }',
  '}',
].join('\n')

const typesContract: Contract = Object.freeze({
  name: WORKSPACE_TYPES_POINT,
  title: '工作区的管理类型',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the management type',
  gives: 'an address to recognise, the materials of the instances there are, a material to inspect',
  caller: 'none',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      name: 'string',
      recognise: 'function',
      admits: 'function',
      inspect: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one kind of workspace a tenant can register',
      fields: Object.freeze({
        extends: Object.freeze({
          shape: Object.freeze({ kind: 'one-of', shapes: [{ kind: 'text' }, { kind: 'null' }] }),
          optional: true,
          says: 'the type this one builds on, or null when it builds on none',
        }),
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name a registration writes; it is the key too',
        }),
        recognise: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'place', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'whether what is at this place is a workspace of this type',
        }),
        admits: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({ name: 'place', shape: Object.freeze({ kind: 'json' }) }),
              Object.freeze({ name: 'asker', shape: Object.freeze({ kind: 'json' }) }),
            ],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'whether this asker may act on it, and with what',
        }),
        inspect: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({ name: 'place', shape: Object.freeze({ kind: 'json' }) }),
              Object.freeze({ name: 'asker', shape: Object.freeze({ kind: 'json' }) }),
            ],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'what is in it now, as the one who asked may see it',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then register a workspace of this type: Workspaces list tells what inspect found.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a name with two types is no type: an operation on a workspace of that type answers unavailable, and a registration does not take it',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: 'typeConformanceCases in @omne-harness/workspace/testing',
  summary:
    'The management types that answer the physical questions of a workspace, by name. Read in the scope of the tenant who asks; a type of the deployment is locked.',
  example: TYPE_EXAMPLE,
})

/** @owner packages/workspace/workspace-cordis-contract */
export class WorkspaceTypesService extends Service {
  static readonly provide = 'workspaceTypes'
  private readonly tree: DynamisService
  private readonly scopeOf: ScopeOf

  constructor(ctx: Context, scopeOf: ScopeOf) {
    super(ctx, WorkspaceTypesService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(typesContract)])
    this.scopeOf = scopeOf
  }

  /** Puts the type for the whole deployment, locked; it is withdrawn when the caller's scope ends. */
  contribute(type: ManagementType): void {
    const { tree } = this
    this.ctx.effect(
      () =>
        tree.put(by => [
          {
            point: WORKSPACE_TYPES_POINT,
            key: type.name,
            id: '',
            scope: deployment,
            rank: 0,
            digest: `${type.name}@${by.fiber}#${by.generation}`,
            item: type,
            lock: true,
          },
        ]),
      'workspaceTypes.contribute',
    )
  }

  /** The types there for this tenant now. A name with two types, a type under another name, or a point that cannot be read, gives none. */
  current(tenant: TenantId): readonly ManagementType[] {
    const scope = this.scopeOf(tenant)
    const read = list<ManagementType>(this.tree.registry(), WORKSPACE_TYPES_POINT, null, scope)
    if (read.kind !== 'read') return []
    return read.items.flatMap(({ entry }) => (entry.item.name === entry.key ? [entry.item] : []))
  }
}
export const workspaceTypesKey = WorkspaceTypesService.provide

export const workspaceTypesPlugin: Plugin.Object = {
  name: 'workspace-types',
  inject: [dynamisKey],
  apply(ctx: Context, config: Readonly<{ scopeOf: ScopeOf }>) {
    new WorkspaceTypesService(ctx, config.scopeOf)
  },
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    workspaceGovernance: WorkspaceGovernanceService
    workspaceInstances: WorkspaceInstancesService
    workspaceCatalog: WorkspaceCatalogService
    workspaceSources: WorkspaceSourcesService
    workspaceTypes: WorkspaceTypesService
  }
}
