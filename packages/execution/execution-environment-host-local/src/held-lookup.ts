import type { HeldSystem, Place } from './content-swap/held-directory.ts'
import { statAt } from './content-swap/name-guard.ts'
import { createHeldPaths } from './held-paths.ts'
import type { FileLookup } from './host-file-lookup.ts'
import { fail, ok, tokenOf } from './host-paths.ts'

async function observed(place: Place): ReturnType<FileLookup> {
  const { parent } = place
  try {
    const stat = await statAt(place)
    if (stat === undefined) return ok(null)
    if (!stat.isFile()) return fail('unsupported')
    if (stat.dev !== (await parent.stat()).dev) return fail('notAuthorized')
    const at = await parent.whereabouts()
    if (!at?.isExact) return fail('unavailable')
    return ok({ object: tokenOf(stat), size: Number(stat.size), directory: at.path })
  } catch {
    return fail('unavailable')
  } finally {
    await parent.close()
  }
}

export const heldLookup =
  (system: HeldSystem) =>
  (root: string, expectedRoot?: string): FileLookup => {
    const paths = createHeldPaths(system, { root, expectedRoot }).bind(held => held.close())
    return async path => {
      const refusal = await paths.checkPath(path)
      if (refusal) return fail(refusal)
      const located = await paths.locate(path)
      return located.ok ? observed(located.value) : located
    }
  }
