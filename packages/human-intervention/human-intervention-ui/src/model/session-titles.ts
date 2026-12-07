import type { TenantId } from '@omne-harness/public-contract'

/** What the assembly lends to name a group by its session: the titles of the sessions it lists, null when untitled. */
export type SessionTitles = Readonly<{
  read: (
    tenant: TenantId,
    sessions: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>
}>
