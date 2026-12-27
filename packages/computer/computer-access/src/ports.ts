import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type {
  Answer,
  HandedBack,
  KeepOutView,
  LockAt,
  PersonBatch,
  PersonDesktop,
  PersonUse,
  WayOff,
  WindowSights,
} from '@omne-harness/computer-contract'
import type { TenantId } from '@omne-harness/legal-identity'

/** The application decides whether this login acts for the tenant; the plugin cannot read a login. */
export interface ComputerPrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: TenantId,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

/** `unknown`: whether it was done cannot be told. */
export type Reach<T> =
  | Readonly<{ kind: 'answered'; answer: Answer<T> }>
  | Readonly<{ kind: 'unavailable' | 'unknown' }>

export interface DesktopPeople {
  keepOut(tenant: TenantId): Promise<Reach<KeepOutView>>
  waysOff(tenant: TenantId): Promise<Reach<readonly WayOff[]>>
  reopen(tenant: TenantId, way: string, app: string | null): Promise<Reach<null>>
  windows(tenant: TenantId): Promise<Reach<PersonDesktop>>
  take(tenant: TenantId, window: string, returnAfterMs: number | null): Promise<Reach<null>>
  use(tenant: TenantId, window: string, batch: PersonBatch): Promise<Reach<PersonUse>>
  lock(tenant: TenantId, at: LockAt): Promise<Reach<null>>
  unlock(tenant: TenantId, at: LockAt): Promise<Reach<null>>
  giveBack(
    tenant: TenantId,
    window: string,
    did: HandedBack['did'],
  ): Promise<Reach<HandedBack | null>>
  replied(
    tenant: TenantId,
    at: Readonly<{ window: string; token: string; heard: boolean }>,
  ): Promise<Reach<null>>
  /** Answers the name of a watch; whatever is there to see of the window is taken by it, a while at a time. */
  watch(tenant: TenantId, window: string, pixels: number): Promise<Reach<number>>
  sights(tenant: TenantId, watch: number): Promise<Reach<WindowSights>>
  unwatch(tenant: TenantId, watch: number): Promise<Reach<null>>
  subscribe(
    tenant: TenantId,
    listener: Readonly<{ changed(): void; closed(): void }>,
  ): (() => void) | undefined
  /** How long a window may stay with a person who does nothing in it, as the tenant set it. */
  returnAfterMs(tenant: TenantId): Promise<number | null>
}

/** The one asked about, or one it sent out with what that goes by; null where it was given nothing. */
export type WindowPlace = Readonly<{ session: string; title?: string | null }>
/** Which session has a window; `elsewhere` any other than those. */
export type WindowPlaces =
  | Readonly<{ kind: 'denied' | 'unavailable' }>
  | Readonly<{
      kind: 'placed'
      of: ReadonlyMap<string, WindowPlace | 'elsewhere' | 'unknown'>
    }>
export interface WindowSessions {
  openerOf(tenant: TenantId, scope: string): Promise<string | undefined>
  placesOf(
    principal: Principal,
    tenant: TenantId,
    session: string,
    scopes: readonly string[],
  ): Promise<WindowPlaces>
}

/** Answers the card a window was given with, as the login who gives it back; `gone`: it waits no more. */
export interface HandoffCards {
  answer(
    principal: Principal,
    tenant: TenantId,
    token: string,
    did: HandedBack['did'],
  ): Promise<'answered' | 'gone' | 'waits' | 'unknown'>
}
