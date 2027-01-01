import { inboxEntryCases } from './entry-conformance.ts'
import { pullStateCases } from './pull-conformance.ts'
import { standingCases } from './standing-conformance.ts'
import { tenantSubscriptionCases } from './tenant-subscriptions-conformance.ts'
import type { StoreConformanceCase } from './store-conformance.ts'

/** The cases kept in files of their own, so that the list of all cases stays within its size. */
export const separateCases: readonly StoreConformanceCase[] = [
  ...pullStateCases,
  ...inboxEntryCases,
  ...tenantSubscriptionCases,
  ...standingCases,
]
