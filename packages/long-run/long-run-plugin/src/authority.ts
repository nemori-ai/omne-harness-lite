import type { LongRunAction, LongRunAuthority } from '@omne-harness/long-run'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { WhoAsks } from './host.ts'

/** What a person does to the book of a conversation of theirs. Whatever else they want of it they say there, and the agent records it. */
const OF_THE_PERSON: ReadonlySet<LongRunAction> = new Set(['open', 'view'])

/** A book is its conversation's: the work of that session does everything to it, a person of the tenant opens and reads it, and nobody else has a standing. */
export function createLongRunAuthority(
  whoAsks: (subject: unknown, tenant: TenantId) => Promise<WhoAsks>,
): LongRunAuthority {
  return {
    async decide({ tenant, subject }, session, action) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return 'denied'
      const who = await whoAsks(subject, legal.value).catch(
        () => ({ kind: 'unavailable' }) as const,
      )
      if (who.kind === 'unavailable') return 'unavailable'
      const isTheirs = who.kind === 'session' && who.session === session
      return isTheirs || (who.kind === 'person' && OF_THE_PERSON.has(action))
        ? 'permitted'
        : 'denied'
    },
  }
}
