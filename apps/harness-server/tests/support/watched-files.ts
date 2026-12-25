import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { onTestFinished } from 'vitest'
import { pollUntil } from './release-tree.ts'

type Client = ClientOf<WorkspaceProtocol>
export type Attached = Parameters<Client['observe']['observe-files']>[0]

/** Observes the files of an instance, and keeps the frames and how the observation ended. */
export function watchedFiles(
  client: Client,
  at: Attached,
  onFrame: () => Promise<void> = async () => {},
) {
  const frames: unknown[] = []
  let ended: unknown
  const stop = new AbortController()
  onTestFinished(() => stop.abort())
  void (async () => {
    const heard = client.observe['observe-files'](at, { signal: stop.signal })
    for (;;) {
      const next = await heard.next()
      if (next.done === true) return (ended = next.value)
      frames.push(next.value)
      await onFrame()
    }
  })().catch(error => (ended = error))
  return {
    frames,
    ended: () => ended,
    /** Waits for frames beyond those there were, and gives how many there are now. */
    async after(count: number, what: string): Promise<number> {
      await pollUntil(
        `a frame after ${what}`,
        async () => frames.length,
        seen => seen > count,
      )
      return frames.length
    },
    /** Waits until nothing has been said for a while, and gives how many frames there are. */
    async quiet(): Promise<number> {
      for (let seen = -1; seen !== frames.length;) {
        seen = frames.length
        await new Promise(resolve => setTimeout(resolve, 1_000))
      }
      return frames.length
    },
  }
}
