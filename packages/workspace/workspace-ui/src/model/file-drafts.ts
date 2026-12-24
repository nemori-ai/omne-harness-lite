import type { Reader } from '@omne-harness/shell-contract'
import type { WorkspaceFileChangeBody } from '@omne-harness/workspace-protocol'
import { changeAt } from './change-names.ts'
import { fileOf, identityOf } from './file-identity.ts'
import type { WatchedInstance } from './file-watch.ts'

/** Which files have a draft on this device, by their identity. Whoever draws files keeps them. */
export type DraftMarks = Readonly<{
  /** The same map until something in it changes. */
  read: () => ReadonlyMap<string, unknown>
  watch: (listener: () => void) => () => void
  relocate: (from: string, to: string) => Promise<void>
}>

export type Move = WorkspaceFileChangeBody['moved'][number]

const NONE: ReadonlyMap<string, unknown> = new Map()

export const NO_DRAFTS: DraftMarks = {
  read: () => NONE,
  watch: () => () => undefined,
  relocate: () => Promise.resolve(),
}

export const movedPath = (path: string, move: Move): string | null => {
  const at = changeAt({ files: [], moved: [move] }, path)
  return at.kind === 'moved' ? at.to : null
}

export const draftedPaths = (drafts: DraftMarks, at: WatchedInstance): readonly string[] =>
  [...drafts.read().keys()].flatMap(identity => {
    const file = fileOf(identity)
    return file !== null && file.workspace === at.workspace && file.instance === at.instance
      ? [file.path]
      : []
  })

/** The drafts of files that nobody has open go where their files went. */
export function moveDrafts(drafts: DraftMarks, at: WatchedInstance, move: Move): void {
  for (const path of draftedPaths(drafts, at)) {
    const to = movedPath(path, move)
    if (to !== null) void drafts.relocate(identityOf({ at, path }), identityOf({ at, path: to }))
  }
}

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
