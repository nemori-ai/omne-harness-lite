import { release } from 'node:os'
import type { PathStyle } from '@omne-harness/execution-environment-contract'
import { listed, type ExecutionInput, type HostExecution } from './execution-backend.ts'
import type { FilesBackend } from './files-backend.ts'
import { syncDirectory } from './host-retained-processes.ts'
import { linuxExecution } from './linux-execution/execution.ts'
import { workingDirectories as linuxWorkingDirectories } from './linux-execution/working-directories.ts'
import { linuxFiles } from './linux-files/backend.ts'
import { macosExecution } from './macos-execution/execution.ts'
import { workingDirectories as macosWorkingDirectories } from './macos-execution/working-directories.ts'
import { macosFiles } from './macos-files/backend.ts'
import { processGroups, type ProcessTrees } from './process-group.ts'
import { plainFiles } from './unknown-system.ts'
import { windowsExecution } from './windows-execution/execution.ts'
import { windowsTrees } from './windows-execution/process-tree.ts'
import { windowsFiles } from './windows-files/backend.ts'

/** What the host provider takes from the system it runs on. Every system gives the same shape. */
export type HostPlatform = Readonly<{
  pathStyle: PathStyle
  files: FilesBackend
  trees: ProcessTrees
  execution(input: ExecutionInput): HostExecution
  /** Whether a process may be left running after its command, and how the name of its marker is made to last. */
  retention: Readonly<{ syncDirectory(directory: string): void }> | undefined
  /** Where the processes of this user work; undefined where the system does not tell. */
  workingDirectories: (() => Promise<readonly string[]>) | undefined
}>

const platforms: Readonly<Partial<Record<NodeJS.Platform, HostPlatform>>> = {
  linux: {
    pathStyle: 'posix',
    files: linuxFiles,
    trees: processGroups,
    execution: linuxExecution,
    retention: { syncDirectory },
    workingDirectories: linuxWorkingDirectories,
  },
  darwin: {
    pathStyle: 'posix',
    files: macosFiles,
    trees: processGroups,
    execution: macosExecution,
    retention: undefined,
    workingDirectories: macosWorkingDirectories,
  },
  win32: {
    pathStyle: 'windows',
    files: windowsFiles,
    trees: windowsTrees,
    execution: windowsExecution,
    // Windows opens no directory as a file, and NTFS journals the rename.
    retention: { syncDirectory: () => undefined },
    workingDirectories: undefined,
  },
}

/** A system without a row: what needs one is refused, as its prerequisites are not met. */
const unknown: HostPlatform = {
  pathStyle: 'posix',
  files: plainFiles,
  trees: processGroups,
  execution: input => ({
    ...linuxExecution(input),
    list: async (scope, held) => listed(held.terminals(scope)),
  }),
  retention: undefined,
  workingDirectories: undefined,
}

export const hostPlatform = (): HostPlatform => platforms[process.platform] ?? unknown

export const hostPathStyle = (): PathStyle => hostPlatform().pathStyle

export const hostSystem = (): Readonly<{ os: NodeJS.Platform; release: string }> =>
  Object.freeze({ os: process.platform, release: release() })
