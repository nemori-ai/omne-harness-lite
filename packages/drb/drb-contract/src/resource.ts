import type { LastKnown, SubscriptionEntry, Watching } from './resource-answers.ts'
import type { DrbId, Json, ResourceRef, Role, TenantId } from './values.ts'

export type Asker = Readonly<{ tenant: TenantId; principal: unknown }>

export type Resolved =
  | Readonly<{ state: 'found'; title: string; describe: string; bars?: true }>
  | Readonly<{ state: 'not-found' }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

/** What a reference comes to once its kind read the way it is written: `ref` is what is kept. `next`: what to give in place of one that names nothing. */
export type Named =
  | Readonly<{ state: 'named'; ref: ResourceRef }>
  | Readonly<{ state: 'not-found'; next?: string }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

/** `unfinished`: one sentence on what is not done in it yet, whatever becomes of the member. In `Resolved`, `bars`: what it gives may keep other directories from being written, which has to be known while it does not answer. */
export type Availability = (
  | Readonly<{ state: 'ready' }>
  | Readonly<{ state: 'missing'; condition: string; next: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>
  | Readonly<{ state: 'basis-unavailable'; reason: string; lastKnown?: LastKnown }>
) &
  Readonly<{ unfinished?: string }>
export type Supported<T> =
  | Readonly<{ state: 'supported'; value: T }>
  | Readonly<{ state: 'unsupported'; reason: string }>

/** `request`: the key this piece of work is recalled by when the caller names none. */
export type Bound =
  | Readonly<{ ok: true; arguments: Json; request?: string }>
  | Readonly<{ ok: false; reason: string }>
/** Another operation of the same DRB an operation takes its input from: DRB does it first and gives `bind` what it gave a program. `source` answers null when the input needs none, or is not one `bind` takes. */
export type OperationSource = Readonly<{ member: string; operation: string; input: Json }>

export type OperationSpec = Readonly<{
  name: string
  summary: string
  parameters: Json
  target: Readonly<{ tool: string; command: string }>
  /** Reads the caller's input with the member's scope as the arguments of the target; leaving the scope is refused. */
  bind(input: Json, scope: Json | undefined, given?: Json): Bound
  source?(input: Json): OperationSource | null
  conditions?: readonly string[]
  effect: 'internal' | 'external'
}>

export type ChangesAnswer =
  | Readonly<{
      state: 'observable'
      source: string
      filter: Json
      subscriptions?: readonly SubscriptionEntry[]
      standing?: Watching
    }>
  | Readonly<{ state: 'query-only'; how: string }>
  | Readonly<{ state: 'unsupported'; reason: string }>

/** A root the session's working directory takes: the directory, what it is called, whether anything can be written in it, and what a file request may read and write because of it. `within`: the directory of the whole it is a part of. */
export type DirectoryRoot = Readonly<{
  directory: string
  name: string
  writable: boolean
  scope: Json
  within?: string
}>
/** A candidate source of the selected resource's layer. Two with the same key are one source. */
export type LayerSource = Readonly<{ key: string; source: Json }>
export type Contribution = Readonly<{
  roots: readonly DirectoryRoot[]
  layer: readonly LayerSource[]
}>
export const NO_CONTRIBUTION: Contribution = Object.freeze({ roots: [], layer: [] })

export type SettleEvent = 'sleep' | 'wake' | 'release' | 'delete'
export type Settled =
  | Readonly<{ state: 'done'; verified?: boolean; note?: string }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

export interface ResourceKind {
  readonly title: string
  readonly reference: string
  readonly directory?: true
  /** For a kind whose members are known to people and agents by something else than what is kept, such as a path: read once when a member is put in, never after. Left out, a reference is kept as it is written. It changes nothing and says of one the asker may not see what it says of one that is not there. */
  named?(ref: ResourceRef, asker: Asker): Promise<Named>
  resolve(ref: ResourceRef, asker: Asker): Promise<Resolved>
  availability(ref: ResourceRef, asker: Asker): Promise<Availability>
  operations(
    ref: ResourceRef,
    role: Role,
    asker: Asker,
  ): Promise<Supported<readonly OperationSpec[]>>
  changes(ref: ResourceRef, asker: Asker): Promise<ChangesAnswer>
  contributes(ref: ResourceRef, asker: Asker): Promise<Contribution>
  settle(ref: ResourceRef, event: SettleEvent, drb: DrbId, asker: Asker): Promise<Settled>
}

export const DRB_RESOURCES_POINT = 'drb.resources'

export type KindView = Readonly<{ kind: string; title: string; reference: string }>
export const DRB_KIND_VIEW: KindView = Object.freeze({
  kind: 'drb',
  title: 'DRB',
  reference: 'another DRB by its id, no scope: {"kind":"drb","identity":"drb_…"}',
})
