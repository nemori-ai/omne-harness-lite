import type { TenantId } from '@omne-harness/public-contract'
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

/** The title of one session: undefined while it is not known, and for good when nothing lends titles or none is read. */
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
        if (!gone && read.has(session)) setKnown({ session, title: read.get(session) ?? null })
      },
      () => undefined,
    )
    return () => {
      gone = true
    }
  }, [source, tenant, session])
  return known !== undefined && known.session === session ? known.title : undefined
}
