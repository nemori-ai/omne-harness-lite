import type { FileHandle } from 'node:fs/promises'
import type {
  FacilityResult,
  FileSystemFacility,
  HandleGeneration,
  ObjectToken,
  ProviderFacts,
  TextOfFile,
} from '@omne-harness/execution-environment-contract'
import type { ExcludedBounds } from './excluded-paths.ts'
import type { SwapStep } from './content-swap/file-swap.ts'
import type { HostFileDiagnostic } from './host-file-batch.ts'
import type { FileLookup } from './host-file-lookup.ts'
import type { HostFilesLimits } from './host-file-tree.ts'
import type { CloseHandle } from './host-paths.ts'

export type FilesInput = ExcludedBounds &
  Readonly<{
    /** The identity a root was verified with before; a root without one is recorded at its first use. */
    textOf?: (() => TextOfFile<unknown> | undefined) | undefined
    expectedRoot(root: string): string | undefined
    stateDirectory: string | undefined
    limits: HostFilesLimits
    generation: string
    running: Set<string>
    diagnose: ((diagnostic: HostFileDiagnostic) => void) | undefined
    onStep: ((step: SwapStep) => Promise<void>) | undefined
    now: (() => number) | undefined
  }>

/** Whom the operations are for: what they open and hand out is counted as this owner's. */
export type FilesOwner = Readonly<{
  /** What is set aside for them is counted together and read by them alone; without it nothing is. */
  share: string | undefined
  issue(object: ObjectToken): HandleGeneration
  /** Closes what was opened for a handle just handed out; when that fails it stays open under the handle. */
  closeIssued(opened: FileHandle, issued: HandleGeneration): Promise<void>
  close: CloseHandle
  leave(file: FileHandle): void
  drain(): Promise<void>
  sealed(): boolean
}>

export type OwnedFiles = Omit<FileSystemFacility<unknown>, 'close'> &
  Readonly<{
    /** Why a handle at this path may not be closed: it lies below no root of the scope. */
    closeRefusal(requestId: string, path: string): Promise<FacilityResult<never> | undefined>
  }>

/** How one system does the files facility. */
export type FilesBackend = Readonly<{
  prerequisite(directory?: string): Promise<ProviderFacts['prerequisites']>
  objectToken(path: string): Promise<ObjectToken>
  lookup(root: string, expected?: string): FileLookup
  engine(input: FilesInput): (owner: FilesOwner) => OwnedFiles
}>
