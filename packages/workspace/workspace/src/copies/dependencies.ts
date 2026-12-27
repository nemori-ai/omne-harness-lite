import type {
  CopyDirectories,
  CopyStore,
  CopyTermsReader,
  CopyUses,
  InstanceId,
  LandingId,
  ProcessesBelow,
  WorkspaceContents,
} from '@omne-harness/workspace-contract'
import type { WorkspaceDependencies } from '../dependencies.ts'

export type CopiesDependencies<P> = WorkspaceDependencies<P> &
  Readonly<{
    copies: CopyStore
    contents: Pick<WorkspaceContents, 'list' | 'read' | 'stat'>
    directories: CopyDirectories
    processes: ProcessesBelow
    uses: CopyUses
    terms: CopyTermsReader
    /** By its real path. Copies are laid out below it, and nothing else is there. */
    copiesDirectory: string
    now: () => number
    diagnose: (found: string) => void
    /** Whoever does the landings has something to do now. */
    landingAsked?: (source: InstanceId) => void
  }>

export type CopyDeps = Omit<CopiesDependencies<never>, 'authority'> &
  Readonly<{ authority: Pick<CopiesDependencies<never>['authority'], 'isTenant'> }>

/** Each keeps what it is told to hold until it is let go of, whatever the others do. */
export const lineOf = {
  source: (source: InstanceId) => `source ${source}`,
  copy: (copy: InstanceId) => `copy ${copy}`,
  landing: (landing: LandingId) => `landing ${landing}`,
  landed: (landing: LandingId) => `landed ${landing}`,
}

/** The marks of a clash in a copy begin with these, so that what is left of them is found again. */
export const SIDES = { copy: 'in this copy', source: 'in the source' }
export const MARKS = [`<<<<<<< ${SIDES.copy}`, `>>>>>>> ${SIDES.source}`]
