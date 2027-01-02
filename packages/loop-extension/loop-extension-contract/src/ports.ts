import type {
  AgentExecutionId,
  LoopExtensionImplementation,
  PassageId,
} from '@omne-harness/agent-contract'
import type { AssetLayerSource, Candidate, CapabilityId } from '@omne-harness/assets'
import type { Access, TenantId } from '@omne-harness/legal-identity'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import type { EnabledExtensionsView, EnabledMember } from './block.ts'

export type PackageDirectory =
  | Readonly<{ kind: 'directory'; path: string }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unavailable' }>

export type RunSetting =
  | Readonly<{ kind: 'value'; value: boolean }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unavailable' }>

/** What the assets and the settings of one tenant give this group. `body` and `basis` answer undefined when they cannot read; `changes` calls after each committed change. Unreadable is never empty. */
export type TenantExtensionSources = Readonly<{
  layers: readonly AssetLayerSource[]
  body(version: Pick<Candidate, 'asset' | 'version' | 'within' | 'valueAt'>): Promise<unknown>
  run(
    held: Readonly<{ capability: CapabilityId; asset: string; from?: string }>,
  ): Promise<RunSetting>
  locate(version: Pick<Candidate, 'asset' | 'version'>): Promise<PackageDirectory>
  basis(): Promise<EnabledExtensionsView['basis'] | undefined>
  /** Whether code of this origin may have what is said and found in a session now; false where that cannot be told. Without it, all code may. */
  mayTakeContent?(placedBy: string): Promise<boolean>
  changes: Readonly<{ subscribe(listener: () => void): () => void }>
}>

export interface ExtensionSources<P> {
  /** The sources of the tenant of this access, the same object for as long as they stay; undefined when they are away. */
  of(access: Access<P>): Promise<TenantExtensionSources | undefined>
}

export type EnabledExtensionsRead =
  | Readonly<{ kind: 'view'; view: EnabledExtensionsView }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export const UNUSABLE_EXTENSION = Object.freeze({
  'not-held': 'this tenant does not hold it',
  disabled: 'it is disabled',
  'no-version': 'no version of it is in force',
  'loop-point': 'it stands on a point of a loop and not of Agent',
  'plugin-program': 'a plugin brings it, and it runs a program: only one you hold yourself may',
  'no-builtin': 'its builtin implementation is not there',
  'plugin-not-let':
    'the plugin that brings it may not see what is in a session: allow that on the page of the plugin',
  'program-closed':
    'it runs a program on your machine, and nobody opened that on the page of this agent yet',
  'program-unsettled':
    'it runs a program on your machine, and what was set for that belongs to an earlier version of this agent and is not carried over yet',
} as const)
export type UnusableExtension = keyof typeof UNUSABLE_EXTENSION

export type NamedExtension =
  | Readonly<{ kind: 'usable'; member: EnabledMember; runs: 'builtin' | 'command' }>
  | Readonly<{ kind: 'unusable'; why: UnusableExtension }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export interface EnabledExtensionsViews<P> {
  read(access: Access<P>): Promise<EnabledExtensionsRead>
  named(access: Access<P>, name: string): Promise<NamedExtension>
}

export type BuiltinExtension = LoopExtensionImplementation['invoke']

/** A builtin implementation as the tenant of a call finds it. Two different ones under one name are a conflict. */
export type BuiltinLookup =
  | Readonly<{ kind: 'registered'; invoke: BuiltinExtension; placedBy?: string }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'unavailable' }>

/** The builtin implementations by name. A registration is one contribution: leaving withdraws only itself. */
export interface BuiltinExtensions {
  register(name: string, invoke: BuiltinExtension): void
  lookup(name: string, tenant: TenantId): BuiltinLookup
}

export type RunLocation =
  | Readonly<{ kind: 'location'; scope: ScopeRef; cwd: string }>
  | Readonly<{ kind: 'unavailable' }>

/** Where one call of a command implementation runs. The assembly answers it; this group does not know a session. */
export interface RunLocations<P> {
  of(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; passage: PassageId }>,
  ): Promise<RunLocation>
}
