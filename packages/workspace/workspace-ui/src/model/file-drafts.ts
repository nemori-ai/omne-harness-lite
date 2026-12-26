import type { Reader } from '@omne-harness/shell-contract'
import { fileOf } from './file-identity.ts'
import type { WatchedInstance } from './file-watch.ts'

/** Which files have a draft on this device, by their identity. Whoever draws files keeps them. */
export type DraftMarks = Readonly<{
  /** The same map until something in it changes. */
  read: () => ReadonlyMap<string, unknown>
  watch: (listener: () => void) => () => void
  relocate: (from: string, to: string) => Promise<void>
}>

const NONE: ReadonlyMap<string, unknown> = new Map()

export const NO_DRAFTS: DraftMarks = {
  read: () => NONE,
  watch: () => () => undefined,
  relocate: () => Promise.resolve(),
}

/** The drafts of an instance: the path of the file of each, and `apart` when it is not of the file there now. */
export const draftsIn = (
  drafts: DraftMarks,
  at: WatchedInstance,
): readonly Readonly<{ path: string; apart: string | null }>[] =>
  [...drafts.read().keys()].flatMap(identity => {
    const file = fileOf(identity)
    return file !== null && file.workspace === at.workspace && file.instance === at.instance
      ? [{ path: file.path, apart: file.apart }]
      : []
  })

/** The marks of whoever draws files now; none while nobody does. */
export const draftsOf = (viewer: Reader<Readonly<{ drafts: DraftMarks }>>): DraftMarks => {
  const now = () => viewer.get()?.drafts ?? NO_DRAFTS
  return {
    read: () => now().read(),
    watch(listener) {
      let stop = now().watch(listener)
      const leave = viewer.subscribe(() => {
        stop()
        stop = now().watch(listener)
        listener()
      })
      return () => {
        leave()
        stop()
      }
    },
    relocate: (from, to) => now().relocate(from, to),
  }
}
