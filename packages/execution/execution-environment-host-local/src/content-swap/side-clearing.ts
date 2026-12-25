import type { FileHandle } from 'node:fs/promises'
import type { FileSetAsideAt, FileSetAsideRoom } from '@omne-harness/execution-environment-contract'
import { errorCode, type CloseHandle, type FileStats } from '../host-paths.ts'
import { contentOf } from './file-content.ts'
import { readFlags, type HeldDirectory, type Place } from './held-directory.ts'
import type { KeptFiles } from './kept-files.ts'
import { isSame, pathAt, statAt } from './places.ts'
import { foundName, sideNames, type SideNames } from './side-names.ts'
import { firstTold, landed, takenBack } from './turn-work.ts'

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

/** A copy is made under a name of its own as a file of ours that has no other name. */
const isOwn = (stat: FileStats) =>
  stat.isFile() && stat.nlink === 1n && stat.uid === BigInt(process.geteuid?.() ?? -1)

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

  const tell = (aside: FileSetAsideAt) => {
    if (firstTold(aside))
      diagnose({ kind: 'leftoverSetAside', path: aside.path, kept: aside.kept.id })
  }

  const isUnreadable = (file: FileHandle) =>
    contentOf(file).then(
      () => false,
      error => errorCode(error) === 'EIO',
    )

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
    as: 'leftover' | 'ours',
  ): Promise<Uncleared | FileSetAsideAt | undefined> {
    // However large it has become, it has to go somewhere: only what is there already counts.
    const refusal = await kept.refusalFor(0n)
    if (refusal !== undefined) return refusal
    await side.parent.mayTake(side.name)
    const path = await pathAt(place)
    const was = await file.stat({ bigint: true })
    const { kept: copy, isAll } = await kept.keepAll(file, { path })
    const aside = copy && { path, kept: copy }
    if (aside !== undefined) landed(aside, as)
    let failure: unknown
    try {
      if (isAll) {
        await side.parent.remove(side.name)
        return aside
      }
    } catch (error) {
      failure = error
    }
    // Only what is still at its name, and sure to stay there, is not lost with the copy of it.
    const isSure = await side.parent.isSettled()
    const now = isSure ? await statAt(side).catch(() => 'unseen' as const) : 'unseen'
    if (now === undefined && isAll) return aside
    if (aside !== undefined) {
      if (typeof now === 'object' && isSame(now, was) && takenBack(aside))
        await kept.discard(aside.kept)
      else tell(aside)
    }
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
    if (side.name === beside.sides.copied && isOwn(now)) {
      await side.parent.remove(side.name)
      return undefined
    }
    const file = await readableAt(side).catch(error => {
      if (errorCode(error) === 'EIO') return 'odd' as const
      throw error
    })
    if (file === undefined) return undefined
    if (file === 'odd') return putOut(side, beside)
    const isHeld = side.name === beside.sides.held
    try {
      if (!(await isStillThere(file, place))) {
        if (kept !== undefined)
          return await setAside(kept, file, side, place, isHeld ? 'leftover' : 'ours')
        if (isHeld) return 'unavailable'
      }
      await side.parent.remove(side.name)
      return undefined
    } catch (error) {
      if (errorCode(error) === 'EIO' && (await isUnreadable(file)))
        return await putOut(side, beside)
      throw error
    } finally {
      await close(file)
    }
  }

  async function clear(beside: Beside): Promise<Cleared> {
    const { parent, sides } = beside
    const leftover: FileSetAsideAt[] = []
    for (const name of [sides.held, sides.staged, sides.copied]) {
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
