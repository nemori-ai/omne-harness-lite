import { Service, type Context, type Plugin } from '@deepseek-ai/cordis'
import { declare, deployment, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type {
  CopyUpkeep,
  ManagementType,
  WorkspaceCatalog,
  WorkspaceCopies,
  WorkspaceFileChanges,
  WorkspaceFileNews,
  WorkspaceFiles,
  WorkspaceGovernance,
  WorkspaceInstances,
  WorkspaceNames,
  WorkspaceSources,
} from '@omne-harness/workspace-contract'

import type { WorkspaceConventionsService } from './conventions-point.ts'

export {
  CONVENTION_EXAMPLE,
  WORKSPACE_CONVENTIONS_POINT,
  workspaceConventionsKey,
  WorkspaceConventionsService,
  conventionsOnPoint,
  type ConventionsOnPoint,
} from './conventions-point.ts'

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
  abstract readonly setRulesReach: WorkspaceGovernance<unknown>['setRulesReach']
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
  abstract readonly enclosing: WorkspaceInstances<unknown>['enclosing']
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

/** @owner packages/workspace/workspace-cordis-contract */
export abstract class WorkspaceContentsService extends Service implements WorkspaceFiles<unknown> {
  static readonly provide = 'workspaceContents'

  constructor(ctx: Context) {
    super(ctx, WorkspaceContentsService.provide)
  }

  abstract readonly list: WorkspaceFiles<unknown>['list']
  abstract readonly look: WorkspaceFiles<unknown>['look']
  abstract readonly seek: WorkspaceFiles<unknown>['seek']
  abstract readonly read: WorkspaceFiles<unknown>['read']
  abstract readonly find: WorkspaceFiles<unknown>['find']
  abstract readonly readOverwritten: WorkspaceFiles<unknown>['readOverwritten']
  abstract readonly write: WorkspaceFiles<unknown>['write']
  abstract readonly fate: WorkspaceFiles<unknown>['fate']
  abstract readonly sendPart: WorkspaceFiles<unknown>['sendPart']
  abstract readonly merge: WorkspaceFiles<unknown>['merge']
  /** What is told here is heard in this process only; the assembly carries it to the others. */
  abstract readonly news: WorkspaceFileNews
  abstract readonly changes: WorkspaceFileChanges<unknown>
  abstract readonly names: WorkspaceNames<unknown>
}
export const workspaceContentsKey = WorkspaceContentsService.provide

/** @owner packages/workspace/workspace-cordis-contract */
export abstract class WorkspaceCopiesService extends Service implements WorkspaceCopies<unknown> {
  static readonly provide = 'workspaceCopies'

  constructor(ctx: Context) {
    super(ctx, WorkspaceCopiesService.provide)
  }

  abstract readonly build: WorkspaceCopies<unknown>['build']
  abstract readonly list: WorkspaceCopies<unknown>['list']
  abstract readonly look: WorkspaceCopies<unknown>['look']
  abstract readonly landed: WorkspaceCopies<unknown>['landed']
  abstract readonly among: WorkspaceCopies<unknown>['among']
  abstract readonly mayLook: WorkspaceCopies<unknown>['mayLook']
  abstract readonly news: WorkspaceCopies<unknown>['news']
  abstract readonly bringBack: WorkspaceCopies<unknown>['bringBack']
  abstract readonly beginRound: WorkspaceCopies<unknown>['beginRound']
  abstract readonly goBack: WorkspaceCopies<unknown>['goBack']
  abstract readonly continueWith: WorkspaceCopies<unknown>['continueWith']
  abstract readonly wasAsked: WorkspaceCopies<unknown>['wasAsked']
  abstract readonly stand: WorkspaceCopies<unknown>['stand']
  abstract readonly takeIn: WorkspaceCopies<unknown>['takeIn']
  abstract readonly finish: WorkspaceCopies<unknown>['finish']
  abstract readonly checked: WorkspaceCopies<unknown>['checked']
  abstract readonly say: WorkspaceCopies<unknown>['say']
  abstract readonly callAway: WorkspaceCopies<unknown>['callAway']
  abstract readonly stands: WorkspaceCopies<unknown>['stands']
  abstract readonly tell: WorkspaceCopies<unknown>['tell']
  abstract readonly discard: WorkspaceCopies<unknown>['discard']
  /** For the one process of the machine that does the landings. */
  abstract readonly upkeep: CopyUpkeep
}
export const workspaceCopiesKey = WorkspaceCopiesService.provide

export const WORKSPACE_TYPES_POINT = 'workspace.types'

const TYPE_EXAMPLE = [
  'The deployment puts one, it is not published:',
  '{ point: "workspace.types", key: "<name>", item: { name, extends, recognise, admits, inspect } }',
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
    'It is put by the deployment; register a workspace of this type: Workspaces list tells what inspect found.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a name with two types is no type: an operation on a workspace of that type answers unavailable, and a registration does not take it',
  version: 1,
  revision: 2,
  keys: 'private',
  conformance: 'typeConformanceCases in @omne-harness/workspace/testing',
  scopes: Object.freeze({
    only: 'deployment',
    why: 'grants-itself',
    note: 'A type names the root a workspace opens, so it decides where an agent reads and writes; a tenant cannot put one.',
  }),
  summary:
    'The management types that answer the physical questions of a workspace, by name. Read for the whole deployment.',
  example: TYPE_EXAMPLE,
})

/** @owner packages/workspace/workspace-cordis-contract */
export class WorkspaceTypesService extends Service {
  static readonly provide = 'workspaceTypes'
  private readonly tree: DynamisService

  constructor(ctx: Context) {
    super(ctx, WorkspaceTypesService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(typesContract)])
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

  /** The types there now. A name with two types, a type under another name, or a point that cannot be read, gives none. */
  current(): readonly ManagementType[] {
    const read = list<ManagementType>(this.tree.registry(), WORKSPACE_TYPES_POINT, null, deployment)
    if (read.kind !== 'read') return []
    return read.items.flatMap(({ entry }) => (entry.item.name === entry.key ? [entry.item] : []))
  }
}
export const workspaceTypesKey = WorkspaceTypesService.provide

export const workspaceTypesPlugin: Plugin.Object = {
  name: 'workspace-types',
  inject: [dynamisKey],
  apply(ctx: Context) {
    new WorkspaceTypesService(ctx)
  },
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    workspaceGovernance: WorkspaceGovernanceService
    workspaceInstances: WorkspaceInstancesService
    workspaceCatalog: WorkspaceCatalogService
    workspaceSources: WorkspaceSourcesService
    workspaceContents: WorkspaceContentsService
    workspaceCopies: WorkspaceCopiesService
    workspaceTypes: WorkspaceTypesService
    workspaceConventions: WorkspaceConventionsService
  }
}
