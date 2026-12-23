import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { PageFrame, TabInfo } from '@omne-harness/browser-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Instant } from '@omne-harness/utc-instant'

/** The application decides whether this login acts for the tenant; the plugin cannot read a login. */
export interface BrowserPrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: TenantId,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

export type SessionScope =
  | Readonly<{ kind: 'scope'; scope: string }>
  | Readonly<{ kind: 'ended' | 'denied' | 'unavailable' }>

/** The scope the tabs of a session are opened in, read as the principal; another tenant's session is denied. */
export interface SessionScopes {
  scopeOf(principal: Principal, tenant: TenantId, session: string): Promise<SessionScope>
}

export type Knowing = 'yes' | 'no' | 'unknown'

/** Absent: the tenant has no browser where it is held, so no tab either. */
export type Reach<T> =
  | Readonly<{ kind: 'answered'; value: T }>
  | Readonly<{ kind: 'absent' | 'unavailable' | 'unknown' }>

/** The browser of the tenant, reached by asking the holder of its tenant unit; taken at each call. */
export interface BrowserPeople {
  tabs(tenant: TenantId, scope: string): Promise<Reach<readonly TabInfo[]>>
  show(
    tenant: TenantId,
    tab: string,
    present: Knowing,
  ): Promise<Reach<'shown' | 'not-present' | 'not-found' | 'failed'>>
  hide(tenant: TenantId, tab: string): Promise<Reach<'hidden' | 'not-found'>>
  giveBack(
    tenant: TenantId,
    tab: string,
    card: Readonly<{ token: string; waits: Knowing }> | null,
  ): Promise<Reach<'returned' | 'card-waits' | 'not-found' | Readonly<{ ask: string }>>>
  picture(
    tenant: TenantId,
    tab: string,
  ): Promise<Reach<Readonly<{ info: TabInfo; frame: PageFrame }> | 'not-found'>>
  clearIdentity(tenant: TenantId): Promise<Reach<'cleared' | 'unavailable'>>
}

export type RememberedEntry = Readonly<{ site: string; name: string; rememberedAt: Instant | null }>
export type KeptWrite = 'done' | 'not-found' | 'not-written' | 'unconfirmed' | 'denied' | 'invalid'

export type KeptSite = Readonly<{
  site: string
  how: 'used' | 'opened' | 'other'
  usedAt: Instant | null
}>

/** What the browser remembers for a tenant, kept in the secret custody; a value never comes out. */
export interface BrowserRemembered {
  list(tenant: TenantId): Promise<readonly RememberedEntry[] | 'unavailable'>
  sites(tenant: TenantId): Promise<readonly KeptSite[] | 'unavailable'>
  replace(tenant: TenantId, site: string, name: string, value: string): Promise<KeptWrite>
  remove(tenant: TenantId, site: string, name: string): Promise<KeptWrite>
}

/** Whether the person who asks is at the machine of the browser, and whether the card a tab is held for waits. */
export interface BrowserSurroundings {
  present(): Knowing
  cardWaits(principal: Principal, tenant: TenantId, token: string): Promise<Knowing>
}

export interface BrowserChanges {
  subscribe(tenant: TenantId, listener: Readonly<{ changed(): void; closed(): void }>): () => void
}
