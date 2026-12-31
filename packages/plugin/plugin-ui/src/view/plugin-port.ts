import type { ComponentType } from 'react'

export type GivenElsewhere = Readonly<{
  category: string
  categoryTitle: string
  name: string
  says: string
}>

/** One member of a plugin as the assets tell it: where it is placed, which side, the category it is one of, and whether it is in effect. */
export type PlacedMember = Readonly<{
  point: string
  key: string
  /** The id of the item, on a point that tells its items by id. */
  id: string | null
  side: 'client' | 'server' | null
  category: string | null
  categoryTitle: string | null
  standing: string
  says: string
  /** Whether it is code that runs once enabled; absent where the server did not say. */
  code?: boolean
  /** What a person sees the member and its point called, when one is written. */
  title?: string
  pointTitle?: string
  gives?: readonly GivenElsewhere[]
}>

export type TakenBack = Readonly<{
  mark: string
  of: string | null
  point: string
  key: string
  id: string | null
  says: string
  title?: string
  pointTitle?: string
}>

export type PluginEffect = Readonly<{
  places: readonly PlacedMember[]
  advice: string | null
  disable: readonly TakenBack[] | null
  remove: readonly TakenBack[] | null
  reaches?: readonly string[]
  gives?: readonly GivenElsewhere[]
  givesCompleteness?: 'complete' | 'partial'
}>

export type PublisherView =
  | Readonly<{ kind: 'person'; through?: string; takenFrom?: string }>
  | Readonly<{ kind: 'agent'; session: string }>
  | Readonly<{ kind: 'unknown' }>
type Described = Readonly<{
  effect?: PluginEffect
  item?: Readonly<{ publisher?: PublisherView }>
}>

export type PluginNotice = Readonly<{ kind: string; text: string }>

export type ActionNotice = Readonly<{
  kind: 'refused' | 'unavailable' | 'unknown'
  text: string
  detail?: string
}>

export type ActionSent = Readonly<{ request: Readonly<{ kind: 'enable' | 'disable' | 'remove' }> }>

export type PluginDetail =
  | Readonly<{ kind: 'reading'; shown?: Described }>
  | Readonly<{ kind: 'read'; asset: Described }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'failed'; notice: PluginNotice }>

export type Gate = Readonly<{ key: string; title: string }>

export type PluginEntry = Readonly<{
  row: Readonly<{
    name: string
    enabled: boolean
    origin: 'official' | 'customized'
    summary: Readonly<{ title: string; description: string }> | null
  }>
  settings: readonly Readonly<{ key: string; view: Readonly<{ kind: string }> }>[]
  asking: readonly Gate[]
  alwaysAsking: readonly Gate[]
  wanting: readonly (Gate & Readonly<{ purpose: string }>)[]
  detail: PluginDetail | null
  action:
    | Readonly<{ kind: 'none' }>
    | Readonly<{ kind: 'submitting'; sent: ActionSent }>
    | Readonly<{ kind: 'done' }>
    | Readonly<{ kind: 'unknown'; sent: ActionSent; confirming: boolean; notice: ActionNotice }>
    | Readonly<{ kind: 'refused'; notice: ActionNotice }>
}>

type Listed =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'unreadable'; notice: PluginNotice }>
  | Readonly<{ kind: 'read'; entries: readonly PluginEntry[]; partial: boolean }>

export type PluginSnapshot =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'unreadable'; notice: PluginNotice }>
  | Readonly<{ kind: 'read'; assets: Listed }>

/** What the page of the plugins reads and does through the assets' governance port: the category `plugin`. */
export type PluginView = Readonly<{
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => PluginSnapshot
  read: () => void
  openAsset: (name: string) => void
  closeAsset: (name: string) => void
  setEnabled: (name: string, enabled: boolean) => void
  remove: (name: string) => void
  confirmAsset: (name: string) => void
  allowGates: (name: string, keys: readonly string[]) => void
  close: () => void
  Row: ComponentType<{ rowKey: string }>
}>

/** The settings one provider declared outside any asset: for a plugin, the ones under `plugin:<its name>`. */
export type DeclaredSettings = Readonly<{
  subscribe: (listener: () => void) => () => void
  getSnapshot: () =>
    | Readonly<{ kind: 'reading' | 'unreadable' }>
    | Readonly<{
        kind: 'read'
        holdings: readonly Readonly<{ rows: readonly { key: string }[] }>[]
      }>
  close: () => void
  Row: ComponentType<{ rowKey: string }>
}>

export type PluginGovernance = Readonly<{
  open: (tenantText: string, category: string) => PluginView
  openIndependent: (tenantText: string, providerId: string) => DeclaredSettings
}>
