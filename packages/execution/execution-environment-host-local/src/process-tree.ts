import type { Readable } from 'node:stream'
import { hostPlatform } from './host-platform.ts'
import type { Tree, TreeSpec } from './process-group.ts'

export type { ReapOutcome, Tree, TreeSpec } from './process-group.ts'

export const killTree = (pid: number, signal: 'SIGTERM' | 'SIGKILL'): boolean =>
  hostPlatform().trees.kill(pid, signal)

export const spawnTree = (spec: TreeSpec): Tree => hostPlatform().trees.spawn(spec)

/** In a child: calls `lost` once when the source ends or fails, which is its parent's death on this pipe. */
export function watchLifeline(source: Readable, lost: () => void): () => void {
  let spent = false
  const fire = () => {
    if (spent) return
    spent = true
    lost()
  }
  source.on('end', fire)
  source.on('close', fire)
  source.on('error', fire)
  return () => {
    spent = true
    source.off('end', fire)
    source.off('close', fire)
    source.off('error', fire)
  }
}
