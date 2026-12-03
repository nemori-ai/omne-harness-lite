import type { Context } from '@deepseek-ai/cordis'
import { OFFICIAL_LOOP_NAME } from '@omne-harness/agent-contract'
import type { LoopSelections, LoopTargetCheck, LoopTargets } from '@omne-harness/session-access'
import { loopSelection } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { LOOP_CATEGORY, type LoopLayers, oneLoop } from '../agent-loops/catalog.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' as const })

/** A name the tenant can select is the official loop, or a loop definition it holds, enabled, in its own layers; a workspace's are not. */
export async function loopTarget(
  layers: LoopLayers | undefined,
  name: string,
): Promise<LoopTargetCheck> {
  if (name === OFFICIAL_LOOP_NAME) return { kind: 'selectable' }
  if (layers === undefined) return UNAVAILABLE
  const one = await oneLoop(layers, name)
  if (!('ok' in one)) return UNAVAILABLE
  if (one.ok === null) return { kind: 'refused', reason: 'unknown-name', detail: null }
  return one.ok.kind === 'disabled'
    ? { kind: 'refused', reason: 'disabled', detail: null }
    : { kind: 'selectable' }
}

export function loopTargets(ctx: Context): LoopTargets {
  const layersOf = askerLayersOf(ctx, LOOP_CATEGORY)
  return { check: async ({ tenant, name }) => loopTarget(await layersOf({ tenant }), name) }
}

// Session lets the access plugin's intake face read the model but not the work, so the work is
// read here as the coordinator reads it, for the login the access plugin admitted.
export function loopSelections(ctx: Context): LoopSelections {
  const readWork = sessionWorkReaderOf(ctx)
  return {
    async read(access) {
      const work = await readWork(access)
      if (work === undefined) return UNAVAILABLE
      if ('failure' in work) return { kind: 'refused', failure: work.failure }
      return { kind: 'read', loop: loopSelection(work.ok), revision: String(work.ok.revision) }
    },
  }
}
