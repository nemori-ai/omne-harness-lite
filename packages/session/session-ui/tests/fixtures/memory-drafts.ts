import type { DeviceDrafts } from '../../src/model/draft-desk.ts'

/** Drafts as a device keeps them: copies, there for the next page. While `isFull` it takes nothing. */
export function memoryDrafts() {
  const kept = new Map<string, unknown>()
  const state = { isFull: false, isUnreadable: false }
  let held: Promise<void> = Promise.resolve()
  let taking: Promise<void> = Promise.resolve()
  const device: DeviceDrafts = {
    read: async key => {
      await held
      if (state.isUnreadable) throw new Error('the device does not say')
      return structuredClone(kept.get(key))
    },
    identities: async () => {
      await held
      return [...kept.keys()]
    },
    writeAll: async (entries, gone) => {
      await taking
      if (state.isFull && entries.length > 0) throw new Error('the device is full')
      for (const key of gone) kept.delete(key)
      for (const [key, value] of entries) kept.set(key, structuredClone(value))
    },
  }
  const until = (set: (wait: Promise<void>) => void) => () => {
    let release: () => void = () => undefined
    set(new Promise(resolve => (release = resolve)))
    return () => release()
  }
  return {
    device,
    state,
    kept,
    size: () => kept.size,
    /** Has the device take its time to answer until the returned function is called. */
    holdReads: until(wait => (held = wait)),
    holdWrites: until(wait => (taking = wait)),
  }
}
