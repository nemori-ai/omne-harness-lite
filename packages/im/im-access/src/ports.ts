import type { ChangeFeed, LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { ImAccounts, ImBriefs, ImExchanges } from '@omne-harness/im-contract'
import type { TenantId } from '@omne-harness/legal-identity'

/** The person who asks, as the assets of a tenant are to see them. */
export type ImEntry =
  | Readonly<{ kind: 'admitted'; subject: unknown }>
  | Readonly<{ kind: 'denied' | 'basis-unavailable' }>
export interface ImEntrance {
  admit(login: LoginIdentity, tenant: TenantId): Promise<ImEntry>
}
export type ImFace = Readonly<{
  exchanges: Pick<ImExchanges, 'page' | 'read' | 'takeOver' | 'handBack' | 'people'>
  accounts: ImAccounts
  briefs: ImBriefs
}>
/** Makes the account of a platform, held by the tenant and switched on, for the person to fill in. */
export interface AccountMaking {
  make(
    asked: Readonly<{ tenant: TenantId; subject: unknown; platform: string; operation: string }>,
  ): Promise<
    | Readonly<{ kind: 'made'; account: string }>
    | Readonly<{ kind: 'denied' | 'unavailable' | 'unknown' }>
  >
}
/** Whether this person may work in a workspace now: what they may not open they cannot have shown to others. */
export interface ShowingPlace {
  mayShow(
    asked: Readonly<{ tenant: TenantId; subject: unknown; workspace: string; instance: string }>,
  ): Promise<
    Readonly<{ kind: 'may'; place: string }> | Readonly<{ kind: 'may-not' | 'unavailable' }>
  >
  /** The model that answers colleagues now, and so reads what is shown; null: that cannot be told. */
  goesTo(tenant: TenantId): Promise<string | null>
}
export type ImFeed = Pick<ChangeFeed, 'subscribe'>
/** The one thing of a tenant whoever watches the IM hears of. */
export const IM_CHANGES = 'im'
