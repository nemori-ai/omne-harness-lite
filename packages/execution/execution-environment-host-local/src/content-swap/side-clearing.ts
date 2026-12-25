import type { FileHandle } from 'node:fs/promises'
import type { FileSetAsideAt, FileSetAsideRoom } from '@omne-harness/execution-environment-contract'
import { errorCode, type CloseHandle } from '../host-paths.ts'
import { contentOf } from './file-content.ts'
import { readFlags, type HeldDirectory, type Place } from './held-directory.ts'
import type { KeptFiles } from './kept-files.ts'
import { isSame, pathAt, statAt } from './places.ts'
import { foundName, sideNames, type SideNames } from './side-names.ts'

export type Uncleared = FileSetAsideRoom | 'unavailable' | 'unknown'

export type LeftoverDiagnostic =
  | Readonly<{ kind: 'leftoverSetAside'; path: string; kept: string }>
  | Readonly<{ kind: 'leftoverFound'; path: string; found: string }>

/** `leftover` is of what was at the names; what never got there is set aside too, and is no news to who writes. */
export type Cleared = Readonly<{
  uncleared: Uncleared | undefined
  leftover: readonly FileSetAsideAt[]
}>

export type Beside = Readonly<{ parent: HeldDirectory; sides: SideNames }>

export type SideClearing = Readonly<{
  /** Leaves nothing under the side names of a name, and nothing that was there untold. */
  clear(beside: Beside): Promise<Cleared>
  tell(aside: FileSetAsideAt): void
}>

/** What such a failure says of a file stays so however often it is opened: it is `odd`, as what is no file is. */
const NEVER_READ: ReadonlySet<string | undefined> = new Set([
  'EACCES',
  'EPERM',
  'ELOOP',
  'EDEADLK',
  'ENODEV',
  'ENXIO',
  'ENOTSUP',
  'EOPNOTSUPP',
])

export async function readableAt({ parent, name }: Place): Promise<FileHandle | 'odd' | undefined> {
  let file: FileHandle | undefined
  try {
    if (!(await parent.look(name)).isFile()) return 'odd'
    file = await parent.open(name, readFlags)
    if ((await file.stat()).isFile()) return file
  } catch (error) {
    await file?.close()
    if (errorCode(error) === 'ENOENT') return undefined
    if (!NEVER_READ.has(errorCode(error))) throw error
    return 'odd'
  }
  await file.close()
  return 'odd'
}

export async function putAt(from: Place, to: Place): Promise<boolean> {
  try {
    if ((await from.parent.moveToFree(from.name, to)) === 'linked')
      await from.parent.remove(from.name)
    return true
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return false
    throw error
  }
}

export function createSideClearing(
  options: Readonly<{
    kept: KeptFiles | undefined
    close: CloseHandle
    diagnose?: ((diagnostic: LeftoverDiagnostic) => void) | undefined
  }>,
): SideClearing {
  const { kept, close } = options

  function diagnose(diagnostic: LeftoverDiagnostic): void {
    try {
      options.diagnose?.(diagnostic)
    } catch {}
  }

  const tell = ({ path, kept: { id } }: FileSetAsideAt) =>
    diagnose({ kind: 'leftoverSetAside', path, kept: id })

  async function isStillThere(side: FileHandle, place: Place): Promise<boolean> {
    const target = await readableAt(place)
    if (target === undefined || target === 'odd') return false
    try {
      const [left, now] = [await side.stat({ bigint: true }), await target.stat({ bigint: true })]
      if (left.size !== now.size) return false
      return (await contentOf(side)).digest === (await contentOf(target)).digest
    } finally {
      await close(target)
    }
  }

  async function setAside(
    kept: KeptFiles,
    file: FileHandle,
    side: Place,
    place: Place,
  ): Promise<Uncleared | FileSetAsideAt | undefined> {
    // However large it has become, it has to go somewhere: only what is there already counts.
    const refusal = await kept.refusalFor(0n)
    if (refusal !== undefined) return refusal
    await side.parent.mayTake(side.name)
    const path = await pathAt(place)
    const was = await file.stat({ bigint: true })
    const { kept: copy, isAll } = await kept.keepAll(file, { path })
    const aside = copy && { path, kept: copy }
    let failure: unknown
    try {
      if (isAll) {
        await side.parent.remove(side.name)
        return aside
      }
    } catch (error) {
      failure = error
    }
    // Only what is still at its name is not lost with the copy of it.
    const now = await statAt(side).catch(() => 'unseen' as const)
    if (now === undefined && isAll) return aside
    if (typeof now === 'object' && isSame(now, was)) {
      if (copy !== undefined) await kept.discard(copy)
    } else if (aside !== undefined) tell(aside)
    if (!isAll) return 'unknown'
    throw failure
  }

  /** It cannot be copied away, so it goes back to its name, or beside it when that is taken or was cut short. */
  async function putOut(side: Place, { parent, sides }: Beside): Promise<undefined> {
    const place = { parent, name: sides.name }
    const isWhole = sideNames(sides.name, parent.fold).tag === sides.tag
    if (side.name === sides.held && isWhole && (await putAt(side, place))) return undefined
    const found = { parent, name: foundName(sides.name) }
    if (!(await putAt(side, found))) throw new Error('the name made up is taken')
    diagnose({ kind: 'leftoverFound', path: await pathAt(place), found: await pathAt(found) })
    return undefined
  }

  async function clearOne(
    side: Place,
    beside: Beside,
  ): Promise<Uncleared | FileSetAsideAt | undefined> {
    const place = { parent: beside.parent, name: beside.sides.name }
    const now = await statAt(side)
    if (now === undefined) return undefined
    const at = await statAt(place)
    if (at !== undefined && isSame(now, at)) {
      await side.parent.remove(side.name)
      return undefined
    }
    const file = await readableAt(side)
    if (file === undefined) return undefined
    if (file === 'odd') return putOut(side, beside)
    try {
      if (!(await isStillThere(file, place))) {
        if (kept !== undefined) return await setAside(kept, file, side, place)
        if (side.name === beside.sides.held) return 'unavailable'
      }
      await side.parent.remove(side.name)
      return undefined
    } finally {
      await close(file)
    }
  }

  async function clear(beside: Beside): Promise<Cleared> {
    const { parent, sides } = beside
    const leftover: FileSetAsideAt[] = []
    for (const name of [sides.held, sides.staged]) {
      const cleared = await clearOne({ parent, name }, beside).catch(() => 'unavailable' as const)
      if (cleared !== undefined && (typeof cleared === 'string' || 'full' in cleared))
        return { uncleared: cleared, leftover }
      if (cleared === undefined) continue
      tell(cleared)
      if (name === sides.held) leftover.push(cleared)
    }
    return { uncleared: undefined, leftover }
  }

  return { clear, tell }
}
