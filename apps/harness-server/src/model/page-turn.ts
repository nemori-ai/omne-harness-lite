export type StorageWaits = Readonly<{
  lockWaitMs: number
  readQueueTimeoutMs: number
  readObservationMs: number
}>

/**
 * The longest the storage may take to turn one page of a model result: the commit that notes the page before, and the read of this one.
 * A commit waits for its turn and for the write lock, `lockWaitMs` each, and for its answer, twice that.
 */
export const longestPageTurnMs = (storage: StorageWaits): number =>
  4 * storage.lockWaitMs + storage.readQueueTimeoutMs + storage.readObservationMs
