import type { TenantId } from '@omne-harness/public-contract'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { InboxHub } from '../model/inbox-hub.ts'
import type { PreferencesDriver } from '../model/preferences-driver.ts'
import type { State } from '../model/preferences-machine.ts'

/** The preferences of one tenant, read while the block is on screen. */
export function usePreferences(
  hub: InboxHub,
  tenant: TenantId,
): Readonly<{ driver: PreferencesDriver; state: State }> {
  const driver = useMemo(() => hub.preferences(tenant), [hub, tenant])
  useEffect(() => {
    driver.open()
    return () => driver.close()
  }, [driver])
  const state = useSyncExternalStore(driver.subscribe, driver.getState)
  return { driver, state }
}
