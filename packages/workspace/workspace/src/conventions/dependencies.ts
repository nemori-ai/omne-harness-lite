import type {
  ConventionStock,
  Interpretations,
  WorkspaceContents,
  WorkspaceFileWrites,
  WorkspaceInstances,
} from '@omne-harness/workspace-contract'

export type ConventionsDependencies<P> = Readonly<{
  instances: Pick<WorkspaceInstances<P>, 'verify'>
  contents: Pick<WorkspaceContents, 'read' | 'stat' | 'spelled'>
  /** Where the calls on one write meet. */
  writes: Pick<WorkspaceFileWrites<P>, 'write' | 'fate'>
  interpretations: Interpretations
  stock: ConventionStock<P>
}>
