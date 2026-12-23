import type {
  ActReport,
  BrowserDestination,
  BrowserIdentity,
  BrowserStep,
  BrowserTabId,
  ElementRef,
  Matches,
  PageBrief,
  PageFrame,
  ReadPage,
  SignInFacts,
  TabInfo,
} from '@omne-harness/browser-contract'
import type { BrowserBackend, BrowserPolicy, ProcessLease, ScopeKey, Timers } from './backend.ts'
import type { BrowserDecisionOracle } from './decision-oracle.ts'
import type { TabSight, ViewRoom } from './page-watch.ts'
import type { HeldTab, PersonSide, Turned } from './person-side.ts'
import type { TenantIdentityKeep } from './tenant-identity.ts'

export type InstanceRefusal =
  | 'notFound'
  | 'closed'
  | 'conflict'
  | 'busy'
  | 'capacity'
  | 'unavailable'
  | 'invalidInput'
export type InstanceAnswer<T> =
  | { readonly kind: 'done'; readonly value: T }
  | { readonly kind: 'rejected'; readonly reason: InstanceRefusal; readonly why?: string }
  | { readonly kind: 'unknown' }

export type TabInput = { readonly tab: BrowserTabId }
export type Knowing = 'yes' | 'no' | 'unknown'
export type SeenTab = Readonly<TabInfo & { scope: ScopeKey; busy: boolean }>
export type ElementName = Readonly<{ role: string; name: string }>
export type TabWhere = Readonly<{ site: string; elements: readonly (ElementName | null)[] }>
export interface BrowserInstance {
  open(
    scope: ScopeKey,
    input: {
      readonly tab: BrowserTabId | null
      readonly destination: BrowserDestination
      readonly identity?: BrowserIdentity
    },
  ): Promise<InstanceAnswer<PageBrief>>
  find(
    scope: ScopeKey,
    input: TabInput & { readonly query: string; readonly role: string | null },
  ): Promise<InstanceAnswer<Matches>>
  read(
    scope: ScopeKey,
    input: TabInput & {
      readonly what: 'text' | 'structure'
      readonly scope: ElementRef | null
      readonly cursor: string | null
      readonly limit?: number
    },
  ): Promise<InstanceAnswer<ReadPage>>
  act(
    scope: ScopeKey,
    input: TabInput & { readonly steps: readonly BrowserStep[]; readonly expect?: string },
  ): Promise<InstanceAnswer<ActReport>>
  shot(
    scope: ScopeKey,
    input: TabInput & { readonly scope: ElementRef | null; readonly longSide: number },
  ): Promise<InstanceAnswer<PageFrame>>
  tabs(
    scope: ScopeKey,
    input: { readonly close: BrowserTabId | null },
  ): Promise<InstanceAnswer<readonly TabInfo[]>>
  give(
    scope: ScopeKey,
    input: TabInput & { readonly token: string; readonly returnAfterMs: number | null },
  ): Promise<InstanceAnswer<PageBrief>>
  takeBack(
    scope: ScopeKey,
    input: TabInput & { readonly token: string; readonly answered: boolean },
  ): Promise<InstanceAnswer<PageBrief>>
  signInFacts(scope: ScopeKey, input: TabInput): Promise<InstanceAnswer<SignInFacts>>
  readonly person: Omit<PersonSide<HeldTab>, 'move' | 'drop'>
  /** The person opens a tab in a scope and has their hands in it from the start; at no address it is blank. */
  openForPerson(
    scope: ScopeKey,
    input: Readonly<{
      url: string | null
      identity: BrowserIdentity
      returnAfterMs: number | null
    }>,
  ): Promise<InstanceAnswer<BrowserTabId>>
  /** The person closes a tab, in whose hands it may be. */
  closeForPerson(tab: BrowserTabId): Promise<Turned | 'not-found'>
  /** What there is to see of a tab from now on; undefined when there is no such tab. */
  watch(
    tab: BrowserTabId,
    room: ViewRoom,
    signal: AbortSignal,
  ): AsyncGenerator<TabSight, 'closed'> | undefined
  /** The tabs of every scope, as they are now. */
  list(): Promise<readonly SeenTab[]>
  onChange(listener: () => void): () => void
  release(scope: ScopeKey): Promise<void>
  clearTenantIdentity(): Promise<'cleared' | 'unavailable'>
  /** The holder lets go of the tenant: the process stops and the instance answers no more. */
  stop(): Promise<void>
  /** Where a tab is now and what each reference names there, null if gone; undefined if unknown. */
  where(tab: BrowserTabId, refs: readonly ElementRef[]): Promise<TabWhere | undefined>
}

export type SecretRefusal = 'wrong-destination' | 'no-secret'
export type SecretAnswer =
  | { readonly kind: 'secret'; readonly text: string; readonly remembered: boolean }
  | { readonly kind: 'refused'; readonly reason: SecretRefusal }
export type SecretResolver = (input: {
  readonly scope: ScopeKey
  readonly reference: string
  readonly destination: string
}) => Promise<SecretAnswer>

export type InstanceOptions = Readonly<{
  backend: BrowserBackend
  lease: ProcessLease
  policy: BrowserPolicy
  timers?: Timers
  clock: () => string
  incarnation: string
  secrets: SecretResolver
  tenantIdentity: TenantIdentityKeep
  decisions?: BrowserDecisionOracle | undefined
}>
