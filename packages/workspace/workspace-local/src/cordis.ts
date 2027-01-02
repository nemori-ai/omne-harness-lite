import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { typeLookup } from '@omne-harness/workspace'
import type {
  CopyUpkeep,
  WorkspaceCatalog,
  WorkspaceConventions,
  WorkspaceCopies,
  WorkspaceFileChanges,
  WorkspaceFileNews,
  WorkspaceFiles,
  WorkspaceGovernance,
  WorkspaceInstances,
  WorkspaceNames,
  WorkspaceSources,
} from '@omne-harness/workspace-contract'
import {
  WorkspaceCatalogService,
  WorkspaceContentsService,
  WorkspaceConventionsService,
  WorkspaceCopiesService,
  WorkspaceGovernanceService,
  WorkspaceInstancesService,
  WorkspaceSourcesService,
  workspaceTypesKey,
} from '@omne-harness/workspace-cordis-contract/cordis'
import {
  createWorkspaceLocalApplication,
  type WorkspaceLocalApplication,
  type WorkspaceLocalOptions,
} from './application.ts'

/** What the assembly gives: everything but the storage, which is injected, and the types, read on the point. */
export type WorkspaceLocalConfiguration = Omit<WorkspaceLocalOptions<unknown>, 'sql' | 'types'> &
  Readonly<{ sql: Omit<WorkspaceLocalOptions<unknown>['sql'], 'storage'> }>

class LocalGovernance extends WorkspaceGovernanceService {
  readonly register: WorkspaceGovernance<unknown>['register']
  readonly grantParticipation: WorkspaceGovernance<unknown>['grantParticipation']
  readonly grantAdmin: WorkspaceGovernance<unknown>['grantAdmin']
  readonly revokeAdmin: WorkspaceGovernance<unknown>['revokeAdmin']
  readonly remove: WorkspaceGovernance<unknown>['remove']
  readonly leave: WorkspaceGovernance<unknown>['leave']
  readonly setRulesReach: WorkspaceGovernance<unknown>['setRulesReach']
  readonly destroy: WorkspaceGovernance<unknown>['destroy']
  readonly operation: WorkspaceGovernance<unknown>['operation']
  constructor(ctx: Context, face: WorkspaceGovernance<unknown>) {
    super(ctx)
    this.register = face.register
    this.grantParticipation = face.grantParticipation
    this.grantAdmin = face.grantAdmin
    this.revokeAdmin = face.revokeAdmin
    this.remove = face.remove
    this.leave = face.leave
    this.setRulesReach = face.setRulesReach
    this.destroy = face.destroy
    this.operation = face.operation
  }
}

class LocalInstances extends WorkspaceInstancesService {
  readonly associate: WorkspaceInstances<unknown>['associate']
  readonly dissociate: WorkspaceInstances<unknown>['dissociate']
  readonly verify: WorkspaceInstances<unknown>['verify']
  readonly locate: WorkspaceInstances<unknown>['locate']
  readonly enclosing: WorkspaceInstances<unknown>['enclosing']
  readonly claim: WorkspaceInstances<unknown>['claim']
  constructor(ctx: Context, face: WorkspaceInstances<unknown>) {
    super(ctx)
    this.associate = face.associate
    this.dissociate = face.dissociate
    this.verify = face.verify
    this.locate = face.locate
    this.enclosing = face.enclosing
    this.claim = face.claim
  }
}

class LocalCatalog extends WorkspaceCatalogService {
  readonly list: WorkspaceCatalog<unknown>['list']
  readonly describe: WorkspaceCatalog<unknown>['describe']
  constructor(ctx: Context, face: WorkspaceCatalog<unknown>) {
    super(ctx)
    this.list = face.list
    this.describe = face.describe
  }
}

class LocalSources extends WorkspaceSourcesService {
  readonly adopt: WorkspaceSources<unknown>['adopt']
  readonly adopted: WorkspaceSources<unknown>['adopted']
  readonly open: WorkspaceSources<unknown>['open']
  constructor(ctx: Context, face: WorkspaceSources<unknown>) {
    super(ctx)
    this.adopt = face.adopt
    this.adopted = face.adopted
    this.open = face.open
  }
}

type Contents = Pick<
  WorkspaceLocalApplication<unknown>,
  'files' | 'fileNews' | 'fileChanges' | 'names'
>

class LocalContents extends WorkspaceContentsService {
  readonly list: WorkspaceFiles<unknown>['list']
  readonly look: WorkspaceFiles<unknown>['look']
  readonly seek: WorkspaceFiles<unknown>['seek']
  readonly read: WorkspaceFiles<unknown>['read']
  readonly find: WorkspaceFiles<unknown>['find']
  readonly readOverwritten: WorkspaceFiles<unknown>['readOverwritten']
  readonly write: WorkspaceFiles<unknown>['write']
  readonly fate: WorkspaceFiles<unknown>['fate']
  readonly sendPart: WorkspaceFiles<unknown>['sendPart']
  readonly merge: WorkspaceFiles<unknown>['merge']
  readonly news: WorkspaceFileNews
  readonly changes: WorkspaceFileChanges<unknown>
  readonly names: WorkspaceNames<unknown>
  constructor(ctx: Context, { files, fileNews, fileChanges, names }: Contents) {
    super(ctx)
    this.list = files.list
    this.look = files.look
    this.seek = files.seek
    this.read = files.read
    this.find = files.find
    this.readOverwritten = files.readOverwritten
    this.write = files.write
    this.fate = files.fate
    this.sendPart = files.sendPart
    this.merge = files.merge
    this.news = fileNews
    this.changes = fileChanges
    this.names = names
  }
}

class LocalConventions extends WorkspaceConventionsService {
  readonly read: WorkspaceConventions<unknown>['read']
  readonly of: WorkspaceConventions<unknown>['of']
  readonly declare: WorkspaceConventions<unknown>['declare']
  readonly fate: WorkspaceConventions<unknown>['fate']
  constructor(ctx: Context, face: WorkspaceConventions<unknown>) {
    super(ctx)
    this.read = face.read
    this.of = face.of
    this.declare = face.declare
    this.fate = face.fate
  }
}

type Copies = NonNullable<WorkspaceLocalApplication<unknown>['copies']>

class LocalCopies extends WorkspaceCopiesService {
  readonly build: WorkspaceCopies<unknown>['build']
  readonly list: WorkspaceCopies<unknown>['list']
  readonly look: WorkspaceCopies<unknown>['look']
  readonly landed: WorkspaceCopies<unknown>['landed']
  readonly among: WorkspaceCopies<unknown>['among']
  readonly mayLook: WorkspaceCopies<unknown>['mayLook']
  readonly news: WorkspaceCopies<unknown>['news']
  readonly bringBack: WorkspaceCopies<unknown>['bringBack']
  readonly beginRound: WorkspaceCopies<unknown>['beginRound']
  readonly goBack: WorkspaceCopies<unknown>['goBack']
  readonly continueWith: WorkspaceCopies<unknown>['continueWith']
  readonly wasAsked: WorkspaceCopies<unknown>['wasAsked']
  readonly stand: WorkspaceCopies<unknown>['stand']
  readonly takeIn: WorkspaceCopies<unknown>['takeIn']
  readonly finish: WorkspaceCopies<unknown>['finish']
  readonly checked: WorkspaceCopies<unknown>['checked']
  readonly say: WorkspaceCopies<unknown>['say']
  readonly callAway: WorkspaceCopies<unknown>['callAway']
  readonly stands: WorkspaceCopies<unknown>['stands']
  readonly tell: WorkspaceCopies<unknown>['tell']
  readonly discard: WorkspaceCopies<unknown>['discard']
  readonly upkeep: CopyUpkeep
  constructor(ctx: Context, { service, upkeep }: Copies) {
    super(ctx)
    this.build = service.build
    this.list = service.list
    this.look = service.look
    this.landed = service.landed
    this.among = service.among
    this.mayLook = service.mayLook
    this.news = service.news
    this.bringBack = service.bringBack
    this.beginRound = service.beginRound
    this.goBack = service.goBack
    this.continueWith = service.continueWith
    this.wasAsked = service.wasAsked
    this.stand = service.stand
    this.takeIn = service.takeIn
    this.finish = service.finish
    this.checked = service.checked
    this.say = service.say
    this.callAway = service.callAway
    this.stands = service.stands
    this.tell = service.tell
    this.discard = service.discard
    this.upkeep = upkeep
  }
}

export function createWorkspaceLocalPlugin() {
  return {
    name: 'workspace-local',
    inject: [storageKey, dynamisKey],
    async apply(ctx: Context, config: WorkspaceLocalConfiguration) {
      const application = createWorkspaceLocalApplication({
        ...config,
        sql: { ...config.sql, storage: ctx.storage },
        types: typeLookup(() => ctx.get(workspaceTypesKey)?.current() ?? []),
      })
      ctx.effect(() => () => application.close(), 'workspace-local.drain')
      const bound = [
        ctx.plugin(LocalGovernance, application.governance),
        ctx.plugin(LocalInstances, application.instances),
        ctx.plugin(LocalCatalog, application.catalog),
        ctx.plugin(LocalSources, application.sources),
        ctx.plugin(LocalContents, application),
        ctx.plugin(LocalConventions, application.conventions),
        ...(application.copies === null ? [] : [ctx.plugin(LocalCopies, application.copies)]),
      ]
      await Promise.all(bound.map(fiber => fiber.await()))
    },
  }
}
