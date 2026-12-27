import {
  createCatalog,
  createConventions,
  createCopies,
  createFileChanges,
  createFileNews,
  createFiles,
  createFileWrites,
  createGovernance,
  createInstances,
  createLandings,
  createNameIndex,
  forgetting,
  createSources,
  type ConventionsDependencies,
  createUpkeep,
  withCopyNews,
  type CopiesDependencies,
  type FileChangesDependencies,
  type FileNewsFeed,
  type FileWrites,
  type FileWritesDependencies,
  type LandingDeps,
  type TypeLookup,
  type WorkspaceAuthority,
} from '@omne-harness/workspace'
import type {
  CopyStore,
  CopyUpkeep,
  FileMerger,
  InstanceId,
  SourceDigests,
  SourceFiles,
  WorkspaceCatalog,
  WorkspaceContents,
  WorkspaceConventions,
  WorkspaceCopies,
  WorkspaceFileChanges,
  WorkspaceFileWrites,
  WorkspaceFiles,
  WorkspaceGovernance,
  WorkspaceInstances,
  WorkspaceNames,
  WorkspaceSources,
} from '@omne-harness/workspace-contract'
import { CHANGE_BOUNDS } from '@omne-harness/workspace-contract'
import { createMinting } from './minting.ts'
import { createSqlWorkspaceStore, type WorkspaceSqlOptions } from './storage/store.ts'

const NAMES_MOST_BYTES = 64 * 1024 * 1024

export type CopiesOptions = Readonly<{ store: CopyStore }> &
  Pick<
    CopiesDependencies<never>,
    'copiesDirectory' | 'directories' | 'landingAsked' | 'processes' | 'terms' | 'uses'
  > &
  Pick<LandingDeps, 'permits'>

export type WorkspaceLocalOptions<P> = Readonly<{
  sql: WorkspaceSqlOptions
  authority: WorkspaceAuthority<P>
  /** The name of this node. One position belongs to at most one active instance of a node. */
  node: string
  sources: Readonly<{ files: SourceFiles; digests: SourceDigests }>
  contents: WorkspaceContents
  merger: FileMerger
  /** Without them no copies are laid here. */
  copies?: CopiesOptions
  clock: Pick<FileWritesDependencies<P>, 'now'> & Pick<FileWritesDependencies<P>['parts'], 'after'>
  keepChangesMs: FileChangesDependencies<P>['keepMs']
  parts: Omit<FileWritesDependencies<P>['parts'], 'after'>
  /** Takes the calls on a write to the one process that answers for the tenant; without it that is this one. */
  atHolder?: (here: FileWrites<P>) => WorkspaceFileWrites<P>
  /** Tells whoever listens in the other processes that files of an instance may have changed. */
  tellElsewhere?: (instance: InstanceId) => void
  diagnose: FileWritesDependencies<P>['diagnose']
  /** The management types there for the tenant who asks. */
  types: TypeLookup
  conventions: Pick<ConventionsDependencies<P>, 'interpretations' | 'stock'>
}>

export type WorkspaceLocalApplication<P> = Readonly<{
  governance: WorkspaceGovernance<P>
  instances: WorkspaceInstances<P>
  catalog: WorkspaceCatalog<P>
  sources: WorkspaceSources<P>
  files: WorkspaceFiles<P>
  fileNews: FileNewsFeed
  fileChanges: WorkspaceFileChanges<P>
  names: WorkspaceNames<P>
  conventions: WorkspaceConventions<P>
  copies: Readonly<{ service: WorkspaceCopies<P>; upkeep: CopyUpkeep }> | null
  close(): Promise<void>
}>

/** The workspace rules over SQL storage. It holds no fact of its own: every one is in the store. */
export function createWorkspaceLocalApplication<P>(
  options: WorkspaceLocalOptions<P>,
): WorkspaceLocalApplication<P> {
  if (options.node === '') throw new TypeError('the node name is empty')
  const deps = {
    authority: options.authority,
    store: createSqlWorkspaceStore(options.sql),
    types: options.types,
    minting: createMinting(),
    node: options.node,
  }
  const instances = createInstances(deps)
  const { contents, merger, clock, parts, atHolder = here => here, tellElsewhere } = options
  const { store } = deps
  const fileNews = createFileNews((instance, after) =>
    store.changes({
      instance,
      after: after ?? Number.MAX_SAFE_INTEGER,
      limit: CHANGE_BOUNDS.page,
      atMs: clock.now(),
    }),
  )
  const fileChanges = createFileChanges({
    instances,
    store,
    contents,
    news: fileNews,
    now: clock.now,
    keepMs: options.keepChangesMs,
    after: clock.after,
    diagnose: options.diagnose,
  })
  const writes = createFileWrites({
    instances,
    contents,
    copies: merger,
    news: {
      tell(news) {
        fileNews.tell(news)
        tellElsewhere?.(news.instance)
      },
    },
    changes: fileChanges,
    diagnose: options.diagnose,
    now: clock.now,
    parts: { ...parts, after: clock.after },
  })
  const names = createNameIndex({
    instances,
    contents,
    news: fileNews,
    now: clock.now,
    mostBytes: NAMES_MOST_BYTES,
  })
  const writesHere = atHolder(writes)
  const copiesOf = ({ store: copies, permits, ...rest }: CopiesOptions) => {
    const own = {
      ...deps,
      ...rest,
      ...withCopyNews(store),
      copies,
      contents,
      changes: fileChanges,
      now: clock.now,
      diagnose: options.diagnose,
    }
    const service = createCopies<P>(own)
    const landings = createLandings({ ...own, permits })
    return {
      service,
      upkeep: createUpkeep(own, { landings, closing: service, landed: service.landed }),
    }
  }
  return {
    ...forgetting(names, { governance: createGovernance(deps), instances }),
    catalog: createCatalog(deps),
    sources: createSources({ ...deps, ...options.sources }),
    files: createFiles({ instances, contents, writes: writesHere }),
    conventions: createConventions({
      instances,
      contents,
      writes: writesHere,
      ...options.conventions,
    }),
    fileNews,
    fileChanges,
    names,
    copies: options.copies === undefined ? null : copiesOf(options.copies),
    async close() {
      names.close()
      await fileChanges.noteOwed()
      await writes.close()
      await fileChanges.close()
      fileNews.close()
    },
  }
}
