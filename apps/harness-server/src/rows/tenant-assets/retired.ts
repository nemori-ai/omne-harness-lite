import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { discardStagingAreas } from '@omne-harness/assets-local'
import { beyondSlots } from '../../locality/retired-slots.ts'

/** Clears, under the root of every domain, the staging areas of slots beyond the configured workers. No process publishes there, so any process may. */
export async function discardRetiredStagings(
  packageRoot: string,
  workers: number,
): Promise<number> {
  let discarded = 0
  for (const domain of await readdir(packageRoot).catch(() => []))
    discarded += await discardStagingAreas(join(packageRoot, domain), name =>
      beyondSlots(name, workers),
    )
  return discarded
}
