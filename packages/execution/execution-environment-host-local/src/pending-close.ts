import type { FileHandle } from 'node:fs/promises'
import { onceClosed } from './content-swap/turn-work.ts'
import type { CloseHandle } from './host-paths.ts'

export type PendingClose = Readonly<{
  count(owner: string): number
  /** Once more what would not close before; what was given up is waited for by nobody. */
  drain(owner: string): Promise<void>
  close(owner: string, handle: Parameters<CloseHandle>[0]): Promise<void>
  /** Given up with the change it was opened for: it is closed when the disk answers. */
  leave(owner: string, file: FileHandle): void
}>

export function createPendingClose(): PendingClose {
  const pendingClose = new Map<Parameters<CloseHandle>[0], { owner: string; isLeft: boolean }>()
  return {
    count: owner => [...pendingClose.values()].filter(each => each.owner === owner).length,
    async drain(owner) {
      for (const [handle, holder] of pendingClose) {
        if (holder.owner !== owner || holder.isLeft) continue
        try {
          await handle.close()
          pendingClose.delete(handle)
        } catch {}
      }
    },
    async close(owner, handle) {
      const isLeft = handle.isLeft?.() === true
      if (isLeft) pendingClose.set(handle, { owner, isLeft })
      const closing = handle.close().then(
        () => void pendingClose.delete(handle),
        () => void pendingClose.set(handle, { owner, isLeft: false }),
      )
      if (!isLeft) await closing
    },
    leave(owner, file) {
      pendingClose.set(file, { owner, isLeft: true })
      onceClosed(file, () => pendingClose.delete(file))
    },
  }
}
