import type {
  CommandFacility,
  CommandRetention,
  Containment,
  EnvironmentFacilities,
  FacilityDescriptor,
  FacilityKey,
  FacilityRequest,
  FileBatchCondition,
  FilesScope,
  FileSystemFacility,
  ProgramFacility,
  TerminalFacility,
  TerminalRef,
  TerminalRetention,
} from '@omne-harness/execution-environment-contract'
import type {
  FileComparers,
  ToolMediaReader,
  ToolMediaSink,
} from '@omne-harness/tool-contract/provider'
import type { SeenFiles } from './seen-files.ts'

type BoundRequest<T> = Omit<T, keyof FacilityRequest<unknown> | 'named'>
type BoundMethod<T> = T extends (request: infer R) => infer Answer
  ? (request: BoundRequest<R>) => Answer
  : never
export type BoundFacility<T> = { readonly [K in keyof T]: BoundMethod<T[K]> }

type BoundTerminal = Omit<BoundFacility<TerminalFacility<unknown>>, 'retention'> & {
  readonly retention?: BoundFacility<TerminalRetention<unknown>>
  isLost(terminal: TerminalRef): boolean
}
type BoundCommand = Omit<BoundFacility<CommandFacility<unknown>>, 'retention' | 'containment'> & {
  readonly retention?: BoundFacility<CommandRetention<unknown>>
  readonly containment?: Containment
}
export type FileOperations = Omit<
  BoundFacility<FileSystemFacility<unknown>>,
  'move' | 'copy' | 'commitBatch' | 'listKept' | 'readKept'
>
type Transfer = BoundRequest<Parameters<FileSystemFacility<unknown>['move']>[0]>

type BatchEntry = Readonly<{ path: string; bytes: Uint8Array }> & FileBatchCondition

export type FilesAuthorEnvironment = Readonly<{
  /** The working directory of this call: relative paths resolve against it. Absent: it has none. */
  directory?: string
  noDirectory?: string
  /** Where a command hands over a product for the model to perceive. */
  media: ToolMediaSink
  reader?: ToolMediaReader
  /** The files this call may read and write, pinned with its directory; names a refusal outside it. */
  scope?: FilesScope
  seen?: SeenFiles
  /** Who compares a file with the one it was made from before it is handed over. Absent: nobody. */
  comparers?: FileComparers
  files: FileOperations & {
    move(
      request: Omit<Transfer, 'target'> & { readonly target: { readonly path: string } },
    ): ReturnType<FileSystemFacility<unknown>['move']>
    copy(
      request: Omit<Transfer, 'target'> & { readonly target: { readonly path: string } },
    ): ReturnType<FileSystemFacility<unknown>['copy']>
    commitBatch(request: {
      readonly entries: readonly BatchEntry[]
    }): ReturnType<FileSystemFacility<unknown>['commitBatch']>
  }
}>

export type ShellAuthorEnvironment = Readonly<{
  /** The working directory of this call: where a command or a new terminal starts by default. */
  directory?: string
  noDirectory?: string
  /** The files this call may read and write, pinned with its directory; checked before a start. */
  scope?: FilesScope
  command: BoundCommand
  terminal: BoundTerminal
  facts: Readonly<{
    os: string
    layer?: string
    release: string
    architecture: string
    facilities: readonly string[]
  }>
}>

export type CodeAuthorEnvironment = Readonly<{
  /** Runs one program in a domain apart from the host. */
  program: BoundFacility<ProgramFacility<unknown>>
}>

export type DeviceAuthorEnvironment = Readonly<{
  device<K extends FacilityKey>(
    descriptor: FacilityDescriptor<K>,
  ): BoundFacility<EnvironmentFacilities[K]>
  media: ToolMediaSink
}>

export type ScreenAuthorEnvironment = DeviceAuthorEnvironment
