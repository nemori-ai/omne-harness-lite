import type { Context } from '@deepseek-ai/cordis'
import type { CanvasPileChanges } from '@omne-harness/canvas-contract'

/** What the canvas-notification row mounts for the canvas: read at each telling, absent while that row is not started. */
export type CanvasHolder = { pileChanges: CanvasPileChanges | null }

const holders = new WeakMap<Context, CanvasHolder>()

export function canvasHolder(ctx: Context): CanvasHolder {
  const root = ctx.root
  const found = holders.get(root)
  if (found !== undefined) return found
  const created: CanvasHolder = { pileChanges: null }
  holders.set(root, created)
  return created
}
