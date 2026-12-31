import type { LineHistory } from '@omne-harness/long-run'
import type { Quotes } from '@omne-harness/long-run-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { decodePosition, encodePosition, entriesSince } from '@omne-harness/session-reading'
import { seenIn, wordsOf } from './entries.ts'
import type { ChangedIn, LineReads } from './ports.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const
/** How many pages of the history of one segment one read takes before it says it could not tell. */
export const HISTORY_PAGE_LIMIT = 256
/** How many quoted words are kept in memory: a word at a place never changes. */
const QUOTES_KEPT = 512

export const beginningOf = (session: string): string =>
  encodePosition({ session: session as SessionId, entry: null })

/** What was said, changed and written in a line, read from the history of its sessions. */
export function createLineHistory(reads: LineReads, changedIn: ChangedIn): LineHistory {
  const quoted = new Map<string, string>()

  async function words(tenant: string, place: string): Promise<string | null> {
    const key = `${tenant}/${place}`
    const kept = quoted.get(key)
    if (kept !== undefined) return kept
    const legal = tenantCodec.parse(tenant)
    const at = decodePosition(place)
    if (!legal.ok || at?.entry == null) return null
    const entry = await reads
      .entry({ tenant: legal.value, session: at.session, entry: at.entry })
      .catch(() => null)
    if (entry === null) return null
    const said = wordsOf(entry) || '(no text: a picture, a file or a recording)'
    quoted.set(key, said)
    if (quoted.size > QUOTES_KEPT)
      for (const oldest of [...quoted.keys()].slice(0, 1)) quoted.delete(oldest)
    return said
  }

  return {
    async since(tenant, session, after, writes) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return UNAVAILABLE
      const since = after ?? beginningOf(session)
      const at = { tenant: legal.value, session: session as SessionId }
      const head = writes ? null : await reads.head(at).catch(() => UNAVAILABLE)
      if (head?.kind === 'unavailable') return UNAVAILABLE
      const pages = writes ? reads.doneAfter : reads.saidAfter
      const entries = await entriesSince(pages, { ...at, session, since }, HISTORY_PAGE_LIMIT)
      if (entries === null) return UNAVAILABLE
      // Read with the calls, the last entry is where the line is; without them it is what the history ends with.
      const last = head === null ? idOf(entries.at(-1)?.entry) : head.value
      const place = last === null ? since : encodePosition({ session: at.session, entry: last })
      return { kind: 'read', value: { seen: seenIn(at.session, entries, changedIn), at: place } }
    },
    async quote(tenant, _session, places) {
      const read = await Promise.all(
        Object.entries(places).map(
          async ([id, place]) =>
            [id, place === undefined ? null : await words(tenant, place)] as const,
        ),
      )
      return Object.fromEntries(read.filter(([, said]) => said !== null)) as Quotes
    },
  }
}

const idOf = (entry: unknown): string | null => {
  const id = (entry as { id?: unknown } | null | undefined)?.id
  return typeof id === 'string' ? id : null
}
