import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type {
  FilePart,
  FileTaken,
  GivenBack,
  InstanceAnswer,
  PersonBatch,
  PersonUse,
  QuestionAnswer,
  SeenTab,
  TabSight,
  Turned,
  ViewRoom,
} from '@omne-harness/browser'
import type { BrowserIdentity } from '@omne-harness/browser-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Instant } from '@omne-harness/utc-instant'

export interface BrowserPrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: TenantId,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

export type SessionScope =
  | Readonly<{ kind: 'scope'; scope: string }>
  | Readonly<{ kind: 'ended' | 'denied' | 'unavailable' }>

/** Which session opened the tabs of a scope: the one asked about or one it sent out, by name; `elsewhere` any other. */
export type ScopePlaces =
  | Readonly<{ kind: 'denied' | 'unavailable' }>
  | Readonly<{
      kind: 'placed'
      of: ReadonlyMap<string, Readonly<{ session: string }> | 'elsewhere' | 'unknown'>
    }>

export interface SessionScopes {
  scopeOf(principal: Principal, tenant: TenantId, session: string): Promise<SessionScope>
  placesOf(
    principal: Principal,
    tenant: TenantId,
    session: string,
    scopes: readonly string[],
  ): Promise<ScopePlaces>
  /** The session of the tenant that opened the tabs of a scope; undefined when that cannot be told. */
  openerOf(tenant: TenantId, scope: string): Promise<string | undefined>
}

/** Absent: the tenant has no browser where it is held, so no tab either. */
export type Reach<T> =
  | Readonly<{ kind: 'answered'; value: T }>
  | Readonly<{ kind: 'absent' | 'unavailable' | 'unknown' }>

export type BrowserChoices = Readonly<{ identity: BrowserIdentity; returnAfterMs: number | null }>

export interface BrowserPeople {
  list(tenant: TenantId): Promise<Reach<readonly SeenTab[]>>
  open(
    tenant: TenantId,
    scope: string,
    input: BrowserChoices & Readonly<{ url: string | null }>,
  ): Promise<Reach<InstanceAnswer<string>>>
  take(
    tenant: TenantId,
    tab: string,
    returnAfterMs: number | null,
  ): Promise<Reach<Turned | 'not-found'>>
  lock(tenant: TenantId, tab: string): Promise<Reach<Turned | 'not-found'>>
  close(tenant: TenantId, tab: string): Promise<Reach<Turned | 'not-found'>>
  unlock(tenant: TenantId, tab: string): Promise<Reach<'unlocked' | 'not-found'>>
  giveBack(
    tenant: TenantId,
    tab: string,
    did: 'done' | 'cannot',
  ): Promise<Reach<GivenBack | 'not-found'>>
  replied(
    tenant: TenantId,
    tab: string,
    token: string,
    heard: boolean,
  ): Promise<Reach<Turned | 'not-found'>>
  heard(
    tenant: TenantId,
    tab: string,
    notice: string,
    interrupted: boolean,
  ): Promise<Reach<'noted'>>
  use(tenant: TenantId, tab: string, batch: PersonBatch): Promise<Reach<PersonUse>>
  handFile(
    tenant: TenantId,
    tab: string,
    part: FilePart,
  ): Promise<Reach<Exclude<PersonUse, 'done'> | FileTaken>>
  answer(
    tenant: TenantId,
    tab: string,
    ask: number,
    answer: QuestionAnswer | null,
  ): Promise<Reach<PersonUse>>
  clearIdentity(tenant: TenantId): Promise<Reach<'cleared' | 'unavailable'>>
}

export type NoticeOf = 'taken' | 'locked' | 'closed' | 'returned'
/** `idle`: the agent was not at work and has nothing to be told. */
export type NoticeHeard = 'interrupted' | 'woken' | 'idle' | 'not-told'

/** Tells the agent whose tab it was what the person did. The same notice told again is told once. */
export interface AgentNotices {
  tell(
    tenant: TenantId,
    notice: Readonly<{ name: string; scope: string; tab: string; of: NoticeOf }>,
  ): Promise<NoticeHeard>
}

/** Answers the card a tab was given with, as the login who gives the tab back; `gone`: it waits no more. */
export interface HandoffCards {
  answer(
    principal: Principal,
    tenant: TenantId,
    token: string,
    did: 'done' | 'cannot',
  ): Promise<'answered' | 'gone' | 'waits' | 'unknown'>
}

export type RememberedEntry = Readonly<{ site: string; name: string; rememberedAt: Instant | null }>
export type KeptWrite = 'done' | 'not-found' | 'not-written' | 'unconfirmed' | 'denied' | 'invalid'

export type KeptSite = Readonly<{
  site: string
  how: 'used' | 'opened' | 'other'
  usedAt: Instant | null
}>

export interface BrowserRemembered {
  list(tenant: TenantId): Promise<readonly RememberedEntry[] | 'unavailable'>
  sites(tenant: TenantId): Promise<readonly KeptSite[] | 'unavailable'>
  replace(tenant: TenantId, site: string, name: string, value: string): Promise<KeptWrite>
  remove(tenant: TenantId, site: string, name: string): Promise<KeptWrite>
}

export interface BrowserSettings {
  of(tenant: TenantId): Promise<BrowserChoices>
}

export interface BrowserSights {
  watch(
    tenant: TenantId,
    tab: string,
    room: ViewRoom,
    signal: AbortSignal,
  ): AsyncGenerator<TabSight, 'closed'> | undefined
  subscribe(tenant: TenantId, listener: Readonly<{ changed(): void; closed(): void }>): () => void
}
