import type { Access } from '@omne-harness/legal-identity'
import type { MentionGiven, MentionRoot } from '@omne-harness/session-cordis-contract/cordis'
import type {
  WorkspaceFileChanges,
  WorkspaceFiles,
  WorkspaceLanded,
  WorkspaceNames,
} from '@omne-harness/workspace-contract'

/** Once `signal` aborts a search gives what it has; by `late` even one that does not answer is waited for no more. */
export type Looking<P> = MentionGiven<P> & Readonly<{ late: AbortSignal }>

/** An instance a session may attach, as it would be named once it is. */
export type Attachable = Readonly<{
  workspace: string
  instance: string
  name: string
  directory: string
}>

export type MentionPorts<P> = Readonly<{
  files(): Pick<WorkspaceFiles<P>, 'look' | 'read' | 'list'> | undefined
  names(): WorkspaceNames<P> | undefined
  landed(): Pick<WorkspaceLanded<P>, 'told'> | undefined
  changes(): Pick<WorkspaceFileChanges<P>, 'since'> | undefined
  /** Those that can be used now, and may be told of only where `canAttach` holds too. Null: they cannot be told. */
  attachable(access: Access<P>, signal: AbortSignal): Promise<readonly Attachable[] | null>
  canAttach(access: Access<P>, one: Pick<Attachable, 'workspace' | 'instance'>): Promise<boolean>
  /** The directory a workspace was added by, as it was written then. */
  addressOf(
    access: Access<P>,
    root: Pick<MentionRoot, 'workspace' | 'instance'>,
  ): Promise<string | null>
  /** Whether the file tools of the session would read for it now, or would ask a person first. */
  mayRead(access: Access<P>): Promise<boolean | 'asks-first' | 'unavailable'>
  now(): number
  /** How long one search may take. */
  withinMs(access: Access<P>): Promise<number>
}>
