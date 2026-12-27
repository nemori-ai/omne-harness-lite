import type {
  CopyDirectories,
  CopyNews,
  CopyStore,
  CopyTermsReader,
  CopyUses,
  InstanceId,
  LandingId,
  ProcessesBelow,
  WorkspaceContents,
  WorkspaceFileChanges,
} from '@omne-harness/workspace-contract'
import type { WorkspaceDependencies } from '../dependencies.ts'

export type CopiesDependencies<P> = WorkspaceDependencies<P> &
  Readonly<{
    copies: CopyStore
    contents: Pick<
      WorkspaceContents,
      'read' | 'stat' | 'look' | 'list' | 'write' | 'overwrittenSince' | 'readOverwritten'
    >
    changes: Pick<WorkspaceFileChanges<never>, 'record' | 'missed'>
    /** Of the store that is given here: what is committed through it is told. */
    news: CopyNews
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
  /** How it was before each step of whoever works in it. */
  steps: (copy: InstanceId) => `steps ${copy}`,
  early: (copy: InstanceId) => `early ${copy}`,
  landing: (landing: LandingId) => `landing ${landing}`,
  landed: (landing: LandingId) => `landed ${landing}`,
}

/** The marks of a clash in a copy begin with these, so that what is left of them is found again. */
export const SIDES = { copy: 'in this copy', source: 'in the source' }
export const MARKS = [`<<<<<<< ${SIDES.copy}`, `>>>>>>> ${SIDES.source}`]
