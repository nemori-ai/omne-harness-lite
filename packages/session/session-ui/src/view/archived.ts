import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { ArchivedStanding } from '../model/archive.ts'
import type { SessionDriver } from '../model/session-driver.ts'

export function useArchived(
  standing: ArchivedStanding | undefined,
  tenant: string | undefined,
  session: string,
  driver: SessionDriver,
): boolean {
  const list = useSyncExternalStore(driver.subscribe, () => driver.getState().list)
  useEffect(() => {
    if (standing === undefined || tenant === undefined || list.kind !== 'read') return
    const listed = list.page.sessions.some(item => item.session === session)
    if (listed === standing.read(tenant, session)) standing.recheck(tenant, list.page)
  }, [standing, tenant, session, list])
  const subscribe = useCallback(
    (listener: () => void) =>
      standing === undefined || tenant === undefined
        ? () => {}
        : standing.subscribe(tenant, listener),
    [standing, tenant],
  )
  return useSyncExternalStore(subscribe, () =>
    standing === undefined || tenant === undefined ? false : standing.read(tenant, session),
  )
}
