import { useSyncExternalStore } from 'react'
import type { LineDriver, LineState } from '../model/line-driver.ts'

export const useLine = (driver: LineDriver): LineState =>
  useSyncExternalStore(driver.subscribe, driver.getState)
