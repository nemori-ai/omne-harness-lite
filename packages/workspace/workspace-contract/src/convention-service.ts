import type { Access, TenantId } from '@omne-harness/legal-identity'
import type { ConventionName, ConventionStanding, Interpretation, Present } from './conventions.ts'
import type { FileAt, RelativePath } from './files.ts'
import type {
  Ahead,
  Forgotten,
  InstanceAt,
  NoRoom,
  NotReached,
  WriteName,
  WriteRefusal,
} from './file-writes.ts'
import type { UnreadableSettings } from './workspace-settings.ts'

/** How a plugin the deployment came with stands for the tenant. `other`: they hold something else of its name. */
export type StockStanding = 'absent' | 'held' | 'disabled' | 'other'

export type PluginNamed = Readonly<{ plugin: string; version: string }>

export type StockedConvention = PluginNamed &
  Readonly<{
    convention: ConventionName
    interpretation: Interpretation
    standing: StockStanding
  }>

export type StockedConventions =
  | Readonly<{ kind: 'read'; stocked: readonly StockedConvention[] }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

export type NotInstalledReason =
  | 'disabled'
  | 'held-other'
  | 'other-version'
  | 'not-stocked'
  | 'denied'
  | 'refused'
  | 'unavailable'

export type Installed =
  | Readonly<{ kind: 'installed' }>
  | Readonly<{ kind: 'not-installed'; reason: NotInstalledReason; detail: string | null }>
  | Readonly<{ kind: 'unknown' }>

/** The plugins the deployment came with, for the conventions they would bring. Whoever knows plugins gives it. */
export interface ConventionStock<P> {
  list(access: Access<P>): Promise<StockedConventions>
  /** Asked again by the same operation, it answers the same install. */
  install(access: Access<P>, operation: string, plugin: PluginNamed): Promise<Installed>
  /** Whether an install of that operation was made; it makes none. */
  installed(access: Access<P>, operation: string, plugin: PluginNamed): Promise<boolean | null>
}

/** What stands on the point of conventions now, as this tenant sees it. */
export interface Interpretations {
  presentFor(tenant: TenantId, convention: ConventionName): Present
  /** Null when the point cannot be read. */
  all(tenant: TenantId): ReadonlyMap<ConventionName, Interpretation> | null
}

export type ConventionHere = Readonly<{
  path: RelativePath
  standing: Exclude<ConventionStanding, { kind: 'code' | 'undeclared' }>
  /** The plugin that would interpret it, when nothing here does. */
  stocked: StockedConvention | null
}>

/** What a directory looks like that nobody declared so. `from`: the plugin that has to be installed first. */
export type ConventionProposal = Readonly<{
  path: RelativePath
  convention: ConventionName
  interpretation: Interpretation
  from: PluginNamed | null
}>

export type ConventionsHere = Readonly<{
  kind: 'read'
  declared: Readonly<{ kind: 'read'; directories: readonly ConventionHere[] }> | UnreadableSettings
  proposed: readonly ConventionProposal[]
}>

export const CONVENTION_BOUNDS = Object.freeze({ directories: 200 })

export type SettingsFile = 'shared' | 'local'

/** `install`: what has to be there first. Without it nothing is declared. */
export type DeclareAsked = Readonly<{
  convention: ConventionName
  into: SettingsFile
  install: PluginNamed | null
}>

export type NotDeclaredReason =
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'unreadable'; file: RelativePath; reason: string }>
  /** What is written on this machine goes before the shared file and says something else. */
  | Readonly<{ kind: 'overridden' }>
  | Readonly<{ kind: 'refused'; reason: WriteRefusal | 'absent' | 'asked-before' }>
  | Readonly<{ kind: 'full'; room: NoRoom }>
  | Readonly<{ kind: 'unavailable' }>

export type DeclareAnswer =
  | Readonly<{ kind: 'declared'; changed: boolean }>
  | Extract<Installed, { kind: 'not-installed' }>
  /** Nothing was written; what was installed for it stays. */
  | Readonly<{ kind: 'not-declared'; why: NotDeclaredReason; isInstalled: boolean }>
  | Readonly<{ kind: 'unknown'; step: 'install' | 'declare' }>
  | Forgotten
  | Ahead
  | NotReached

/** Once it says that it is not declared, that declaration is not made later either. */
export type DeclareFate =
  | Readonly<{ kind: 'declared' }>
  | Readonly<{ kind: 'not-declared'; isInstalled: boolean | null }>
  | Readonly<{ kind: 'unknown' }>
  | NotReached

export interface WorkspaceConventions<P> {
  /** What is declared, and what each of the directories looked at looks like: only what is directly in them counts. */
  read(
    access: Access<P>,
    at: InstanceAt,
    lookedAt: readonly string[],
  ): Promise<ConventionsHere | NotReached>
  declare(
    access: Access<P>,
    at: FileAt,
    name: WriteName,
    asked: DeclareAsked,
  ): Promise<DeclareAnswer>
  fate(access: Access<P>, at: FileAt, name: WriteName, asked: DeclareAsked): Promise<DeclareFate>
}
