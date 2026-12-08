import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { LiveIntake, LiveLegs } from '@omne-harness/live-contract'

/** The application decides whether this login acts for the tenant; the plugin cannot read a login. */
export interface LivePrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: string,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
  /** The text Live tells one login from another by, for this principal; undefined when it has none. */
  loginOf(principal: Principal): string | undefined
}

/** The legs of Live as a device reaches them, taken at each call; absent while the row of Live is not there. */
export type LiveFaces = Pick<LiveLegs, 'offer' | 'recognize' | 'leave' | 'lose' | 'subscribe'> &
  LiveIntake
