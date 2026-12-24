import {
  createCatalog,
  createFileNews,
  createFiles,
  createFileWrites,
  createGovernance,
  createInstances,
  createSources,
  type FileNewsFeed,
  type FileWrites,
  type FileWritesDependencies,
  type TypeLookup,
  type WorkspaceAuthority,
} from '@omne-harness/workspace'
import type {
  CopyStore,
  SourceDigests,
  SourceFiles,
  WorkspaceCatalog,
  WorkspaceContents,
  WorkspaceFiles,
  WorkspaceFileWrites,
  WorkspaceGovernance,
  WorkspaceInstances,
  WorkspaceSources,
} from '@omne-harness/workspace-contract'
import { createMinting } from './minting.ts'
import { createSqlWorkspaceStore, type WorkspaceSqlOptions } from './storage/store.ts'

export type WorkspaceLocalOptions<P> = Readonly<{
  sql: WorkspaceSqlOptions
  authority: WorkspaceAuthority<P>
  /** The name of this node. One position belongs to at most one active instance of a node. */
  node: string
  /** How source roots are read, and the digests their versions are made of. */
  sources: Readonly<{ files: SourceFiles; digests: SourceDigests }>
  contents: WorkspaceContents
  copies: CopyStore
  clock: Pick<FileWritesDependencies<P>, 'now'> & Pick<FileWritesDependencies<P>['parts'], 'after'>
  /** The parts of contents still being sent, held in this process. */
  parts: Omit<FileWritesDependencies<P>['parts'], 'after'>
  /** Takes the calls on a write to the one process that answers for the tenant; without it that is this one. */
  atHolder?: (here: FileWrites<P>) => WorkspaceFileWrites<P>
  /** The management types there for the tenant who asks. */
  types: TypeLookup
}>

export type WorkspaceLocalApplication<P> = Readonly<{
  governance: WorkspaceGovernance<P>
  instances: WorkspaceInstances<P>
  catalog: WorkspaceCatalog<P>
  sources: WorkspaceSources<P>
  files: WorkspaceFiles<P>
  fileNews: FileNewsFeed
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
  const { contents, copies, clock, parts, atHolder = here => here } = options
  const fileNews = createFileNews()
  const writes = createFileWrites({
    instances,
    contents,
    copies,
    news: fileNews,
    now: clock.now,
    parts: { ...parts, after: clock.after },
  })
  return {
    governance: createGovernance(deps),
    instances,
    catalog: createCatalog(deps),
    sources: createSources({ ...deps, ...options.sources }),
    files: createFiles({ instances, contents, writes: atHolder(writes) }),
    fileNews,
    async close() {
      await writes.close()
      fileNews.close()
    },
  }
}
