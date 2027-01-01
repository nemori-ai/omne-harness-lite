import { useSyncExternalStore } from 'react'
import type { SessionDriver } from '../model/session-driver.ts'

/** One part of what the driver holds, drawn again only when that part changes: the whole of it changes with every frame of a session at work. */
export const useDriver = <T>(
  driver: SessionDriver,
  part: (state: ReturnType<SessionDriver['getState']>) => T,
): T => useSyncExternalStore(driver.subscribe, () => part(driver.getState()))
