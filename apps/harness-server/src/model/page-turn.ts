export type StorageWaits = Readonly<{
  lockWaitMs: number
  readQueueTimeoutMs: number
  readObservationMs: number
}>

/** One commit, which waits `lockWaitMs` for its turn, as long for the write lock and twice that for its answer, and then one read. */
export const longestPageTurnMs = (storage: StorageWaits): number =>
  4 * storage.lockWaitMs + storage.readQueueTimeoutMs + storage.readObservationMs
