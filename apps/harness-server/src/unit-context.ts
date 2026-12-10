import { AsyncLocalStorage } from 'node:async_hooks'

const traced = new AsyncLocalStorage<string>()

/** Runs work of one unit so that a fall of the process on it, or on what it started, is traced to the unit. */
export const onUnit = <T>(unit: string, run: () => T): T => traced.run(unit, run)

export const unitNow = (): string | undefined => traced.getStore()
