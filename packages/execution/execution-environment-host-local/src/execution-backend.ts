import type {
  EnvironmentProvider,
  ManagedResource,
  ProviderFacts,
  RecoveryListing,
} from '@omne-harness/execution-environment-contract'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import type { CommandSettings, HostCommands, HostCommandsInput } from './host-command.ts'
import type { RetainedSupervision } from './host-retained-processes.ts'
import type { RetainedTerminalFactory } from './host-retained-terminals.ts'
import type { createHostTerminals, HostTerminals, TerminalSettings } from './host-terminal.ts'
import type {
  HostCommandPrerequisite,
  HostTerminalPrerequisite,
} from './linux-execution/prerequisites.ts'
import type { MacosPrerequisite } from './macos-execution/commands.ts'
import type { WindowsPrerequisite } from './windows-execution/prerequisites.ts'
import type {
  WindowsTerminalCapacity,
  WindowsTerminalPrerequisite,
} from './windows-execution/terminal.ts'

export type CommandPrerequisite =
  | HostCommandPrerequisite
  | MacosPrerequisite
  | WindowsPrerequisite
  | WindowsTerminalPrerequisite

type Missing = Readonly<{
  unavailable(missing: readonly (CommandPrerequisite | HostTerminalPrerequisite)[]): void
}>
export type CommandInput = Omit<HostCommandsInput, 'prerequisites' | 'unavailable'> & Missing
export type TerminalInput = Omit<
  Parameters<typeof createHostTerminals>[0],
  'platform' | 'unavailable'
> &
  Missing

export type ExecutionInput = Readonly<{
  provider: string
  settings: CommandSettings
  terminal: TerminalSettings
  /** The terminals that may be open at the same time in the whole process, where a system needs such a bound. */
  terminalCapacity(): WindowsTerminalCapacity
  stateDirectory?: string | undefined
}>

/** What the provider holds itself, beside what the system can tell of. */
export type HeldResources = Readonly<{
  terminals(scope: ScopeRef): readonly ManagedResource[]
  processes(scope: ScopeRef): readonly ManagedResource[]
  /** False when it cannot be told which processes were left running. */
  isKnown(): Promise<boolean>
  mayHold(key: string): Promise<boolean>
}>

/** How one system starts, stops and finds again what runs in it. */
export type HostExecution = Readonly<{
  prerequisites(): Promise<readonly ProviderFacts['prerequisites'][]>
  commands(input: CommandInput): HostCommands
  terminals(
    input: TerminalInput,
  ): Readonly<{ ordinary: HostTerminals; reserve: RetainedTerminalFactory }>
  retainedSupervision(): Promise<RetainedSupervision | undefined>
  list(scope: ScopeRef, held: HeldResources): Promise<RecoveryListing>
  recover(
    resource: ManagedResource,
    held: HeldResources,
  ): ReturnType<NonNullable<EnvironmentProvider['recover']>>
  retire(): Promise<void>
}>

/** One entry for each key, the last one given for it. */
export const listed = (...lists: (readonly ManagedResource[])[]): RecoveryListing => ({
  kind: 'listed',
  resources: [...new Map(lists.flat().map(resource => [resource.key, resource])).values()],
})
