import type { Access, TenantId } from '@omne-harness/legal-identity'
import type { ConventionName, ConventionStanding, Interpretation, Present } from './conventions.ts'
import type { FileAt, RelativePath } from './files.ts'
import type {
  Ahead,
  Forgotten,
  InstanceAt,
  NoRoom,
  NotReached,
  PutAside,
  WriteName,
  WriteRefusal,
} from './file-writes.ts'
import type { RefusedSettings, UnreadableSettings } from './workspace-settings.ts'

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

export interface ConventionStock<P> {
  list(access: Access<P>): Promise<StockedConventions>
  install(access: Access<P>, operation: string, plugin: PluginNamed): Promise<Installed>
  /** Whether an install of that operation was made; it makes none. */
  installed(access: Access<P>, operation: string, plugin: PluginNamed): Promise<boolean | null>
}

export interface Interpretations {
  presentFor(tenant: TenantId, convention: ConventionName): Present
  all(tenant: TenantId): ReadonlyMap<ConventionName, Interpretation> | null
}

export type ConventionHere = Readonly<{
  path: RelativePath
  writtenIn: SettingsFile
  standing: Exclude<ConventionStanding, { kind: 'code' | 'undeclared' }>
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
  declared:
    | Readonly<{ kind: 'read'; directories: readonly ConventionHere[]; total: number }>
    | UnreadableSettings
    | RefusedSettings
  proposed: readonly ConventionProposal[]
}>

export const CONVENTION_BOUNDS = Object.freeze({ lookedAt: 200, declared: 1_000 })

export type SettingsFile = 'shared' | 'local'

/** `install`: what has to be there first. `withdraw` takes the entry out of the file; `not-here` leaves the shared one and says on this machine that nothing is said. */
export type DeclareAsked = Readonly<{ convention: ConventionName }> &
  (
    | Readonly<{ act: 'follow'; into: SettingsFile; install: PluginNamed | null }>
    | Readonly<{ act: 'withdraw'; into: SettingsFile; install: null }>
    | Readonly<{ act: 'not-here'; into: 'local'; install: null }>
  )

/** What another wrote at the same moment and was put away for it, by the names it is read by. */
export type KeptAside = Readonly<{ what: keyof PutAside; id: string }>

export type NotDeclaredReason =
  | Readonly<{ kind: 'conflict' }>
  | UnreadableSettings
  | RefusedSettings
  | Readonly<{ kind: 'not-editable'; file: RelativePath }>
  | Readonly<{ kind: 'overridden' }>
  | Readonly<{ kind: 'refused'; reason: WriteRefusal | 'absent' | 'asked-before' }>
  | Readonly<{ kind: 'full'; room: NoRoom }>
  | Readonly<{ kind: 'unavailable' }>

export type DeclareAnswer =
  | Readonly<{ kind: 'declared'; changed: boolean; aside: readonly KeptAside[] }>
  | Extract<Installed, { kind: 'not-installed' }>
  | Readonly<{
      kind: 'not-declared'
      why: NotDeclaredReason
      isInstalled: boolean
      aside: readonly KeptAside[]
    }>
  | Readonly<{ kind: 'unknown'; step: 'install' | 'declare' }>
  | Forgotten
  | Ahead
  | NotReached

/** Once it says that it is not declared, that declaration is not made later either. */
export type DeclareFate =
  | Readonly<{ kind: 'declared'; aside: readonly KeptAside[] }>
  | Readonly<{
      kind: 'not-declared'
      isInstalled: boolean | null
      aside: readonly KeptAside[]
    }>
  | Readonly<{ kind: 'unknown' }>
  | NotReached

export interface WorkspaceConventions<P> {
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
