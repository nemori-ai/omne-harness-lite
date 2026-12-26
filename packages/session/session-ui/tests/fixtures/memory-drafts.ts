import type { DeviceDrafts } from '../../src/model/draft-desk.ts'

/** Drafts as a device keeps them: copies, there for the next page. While `isFull` it takes nothing. */
export function memoryDrafts() {
  const kept = new Map<string, unknown>()
  const state = { isFull: false, isUnreadable: false }
  let held: Promise<void> = Promise.resolve()
  const device: DeviceDrafts = {
    read: async key => {
      await held
      if (state.isUnreadable) throw new Error('the device does not say')
      return structuredClone(kept.get(key))
    },
    write: async (key, draft) => {
      if (state.isFull) throw new Error('the device is full')
      kept.set(key, structuredClone(draft))
    },
    remove: async keys => {
      for (const key of keys) kept.delete(key)
    },
  }
  return {
    device,
    state,
    size: () => kept.size,
    /** Has the device take its time to answer until the returned function is called. */
    holdReads: () => {
      let release: () => void = () => undefined
      held = new Promise(resolve => (release = resolve))
      return () => release()
    },
  }
}
