import { AsyncLocalStorage } from 'node:async_hooks'

const current = new AsyncLocalStorage<(path: string) => void>()

/** Made empty where another directory had been put in the place of the one asked for; it is left there. */
export const strayed = (path: string) => current.getStore()?.(path)

export const hearingStrays = <T>(hear: (path: string) => void, work: () => Promise<T>) =>
  current.run(hear, work)
