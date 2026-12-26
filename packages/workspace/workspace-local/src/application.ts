import {
  createCatalog,
  createConventions,
  createFileChanges,
  createFileNews,
  createFiles,
  createFileWrites,
  createGovernance,
  createInstances,
  createNameIndex,
  forgetting,
  createSources,
  type ConventionsDependencies,
  type FileChangesDependencies,
  type FileNewsFeed,
  type FileWrites,
  type FileWritesDependencies,
  type TypeLookup,
  type WorkspaceAuthority,
} from '@omne-harness/workspace'
import type {
  FileMerger,
  InstanceId,
  SourceDigests,
  SourceFiles,
  WorkspaceCatalog,
  WorkspaceContents,
  WorkspaceConventions,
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

export type WorkspaceLocalOptions<P> = Readonly<{
  sql: WorkspaceSqlOptions
  authority: WorkspaceAuthority<P>
  /** The name of this node. One position belongs to at most one active instance of a node. */
  node: string
  sources: Readonly<{ files: SourceFiles; digests: SourceDigests }>
  contents: WorkspaceContents
  copies: FileMerger
  clock: Pick<FileWritesDependencies<P>, 'now'> & Pick<FileWritesDependencies<P>['parts'], 'after'>
  keepChangesMs: FileChangesDependencies<P>['keepMs']
  /** The parts of contents still being sent, held in this process. */
  parts: Omit<FileWritesDependencies<P>['parts'], 'after'>
  /** Takes the calls on a write to the one process that answers for the tenant; without it that is this one. */
  atHolder?: (here: FileWrites<P>) => WorkspaceFileWrites<P>
  /** Tells whoever listens in the other processes that files of an instance may have changed. */
  tellElsewhere?: (instance: InstanceId) => void
  diagnose: FileWritesDependencies<P>['diagnose']
  /** The management types there for the tenant who asks. */
  types: TypeLookup
  /** What interprets the conventions of directories: what is there now, and what could be installed. */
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
  const { contents, copies, clock, parts, atHolder = here => here, tellElsewhere } = options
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
    copies,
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
    async close() {
      names.close()
      await fileChanges.noteOwed()
      await writes.close()
      await fileChanges.close()
      fileNews.close()
    },
  }
}
