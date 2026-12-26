import type { Access } from '@omne-harness/legal-identity'
import type {
  WorkspaceFileChanges,
  WorkspaceFiles,
  WorkspaceNames,
} from '@omne-harness/workspace-contract'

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
  changes(): Pick<WorkspaceFileChanges<P>, 'since'> | undefined
  /** Those that can be used now. Null: they cannot be told. */
  attachable(access: Access<P>): Promise<readonly Attachable[] | null>
  /** The one spelling of a directory of this computer, past every link. Null: there is none. */
  canonical(directory: string): Promise<string | null>
  /** How long one search may take. */
  withinMs(access: Access<P>): Promise<number>
}>
