import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { Reader } from '@omne-harness/shell-contract'
import { useEffect, useState, useSyncExternalStore } from 'react'

/** What the assembly lends to name a session: the titles of the sessions asked for, null when untitled. */
export type SessionTitles = Readonly<{
  read: (
    tenant: TenantId,
    sessions: readonly string[],
  ) => Promise<ReadonlyMap<string, string | null>>
}>

export type SessionTitlesReader = Reader<SessionTitles>

const NONE: SessionTitlesReader = { get: () => undefined, subscribe: () => () => {} }

const lastRead = new WeakMap<SessionTitles, Map<string, string | null>>()
const keyOf = (tenant: TenantId, session: string): string =>
  `${encodeTenantText(tenant)} ${session}`

/** The title of one session: the one last read while it is read again, undefined while none is known, and for good
 * when nothing lends titles or none is read. */
export function useSessionTitle(
  titles: SessionTitlesReader | undefined,
  tenant: TenantId,
  session: string | undefined,
): string | null | undefined {
  const reader = titles ?? NONE
  const source = useSyncExternalStore(reader.subscribe, reader.get)
  const [known, setKnown] = useState<Readonly<{ session: string; title: string | null }>>()
  useEffect(() => {
    if (source === undefined || session === undefined) return undefined
    let gone = false
    source.read(tenant, [session]).then(
      read => {
        if (!read.has(session)) return
        const title = read.get(session) ?? null
        const seen = lastRead.get(source) ?? new Map<string, string | null>()
        lastRead.set(source, seen.set(keyOf(tenant, session), title))
        if (!gone) setKnown({ session, title })
      },
      () => undefined,
    )
    return () => {
      gone = true
    }
  }, [source, tenant, session])
  if (known !== undefined && known.session === session) return known.title
  if (source === undefined || session === undefined) return undefined
  return lastRead.get(source)?.get(keyOf(tenant, session))
}
