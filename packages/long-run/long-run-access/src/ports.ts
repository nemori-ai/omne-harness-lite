import type { ChangeFeed, LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { LongRuns } from '@omne-harness/long-run-contract'

/** The person who looks, as the domain is to see them: the subject its authority checks. */
export type LongRunEntry =
  | Readonly<{ kind: 'admitted'; subject: unknown }>
  | Readonly<{ kind: 'denied' | 'basis-unavailable' }>
export interface LongRunEntrance {
  admit(login: LoginIdentity, tenant: TenantId): Promise<LongRunEntry>
}
export type LongRunFace = Pick<LongRuns, 'open' | 'page' | 'said'>
export type LongRunFeed = Pick<ChangeFeed, 'subscribe'>
