import { createContext, useCallback, useEffect, useSyncExternalStore } from 'react'
import type { SessionPlace, SessionPlaces } from '../model/session-place.ts'

/** The place of the session on show, read when it is opened and again whenever `again` changes. */
export function usePlace(
  places: SessionPlaces | undefined,
  tenant: string | undefined,
  session: string | null,
  again: unknown = null,
): SessionPlace | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      places === undefined || tenant === undefined || session === null
        ? () => undefined
        : places.subscribe(tenant, session, listener),
    [places, tenant, session],
  )
  useEffect(() => {
    if (places !== undefined && tenant !== undefined && session !== null)
      void places.load(tenant, session)
  }, [places, tenant, session, again])
  return useSyncExternalStore(subscribe, () =>
    places === undefined || tenant === undefined || session === null
      ? null
      : places.read(tenant, session),
  )
}

/** The session the one a transcript shows was handed off from; null where it was not handed off. */
export const EarlierSessionContext = createContext<string | null>(null)
