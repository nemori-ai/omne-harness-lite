import { constants } from 'node:fs'
import { link, lstat, open, rename, unlink } from 'node:fs/promises'
import type {
  ExpectedContent,
  FacilityReason,
  FileContent,
  FileKeptRef,
  FileVersion,
} from '@omne-harness/execution-environment-contract'
import {
  changeFailure,
  errorCode,
  fdPath,
  tokenOf,
  versionOf,
  type CloseHandle,
  type FileStats,
} from '../host-paths.ts'
import { contentOf, meets } from './file-content.ts'
import type { KeptFiles } from './kept-files.ts'
import { openedAt, pathAt, type Place } from './name-guard.ts'
import { sideNames } from './side-names.ts'
import { writeStaged, type Replacement } from './staged-file.ts'

export type SwapStep =
  | 'created'
  | 'staged'
  | 'linked'
  | 'checked'
  | 'swapped'
  | 'rechecked'
  | 'kept'
  | 'released'

export type Unswapped =
  | Readonly<{ kind: 'conflict'; present: FileContent | null }>
  | Readonly<{ kind: 'refused'; reason: FacilityReason }>
  | Readonly<{ kind: 'unknown' }>

export type Swapped<T> = Readonly<{ kind: 'done'; value: T; kept?: FileKeptRef }> | Unswapped

/** The content a change depends on, and where what is written into it meanwhile goes. */
export type Condition = Readonly<{ expected: ExpectedContent; kept: KeptFiles }>

export type FileSwap = Readonly<{
  replace(
    place: Place,
    was: FileStats,
    to: Replacement,
    version: FileVersion | undefined,
  ): Promise<Swapped<FileStats>>
  replaceContent(
    place: Place,
    was: FileStats,
    to: Replacement,
    condition: Condition,
  ): Promise<Swapped<FileStats>>
  /** The same with what its caller has staged beside the name already. */
  replaceStaged(place: Place, was: FileStats, condition: Condition): Promise<Swapped<undefined>>
  removeContent(place: Place, was: FileStats, condition: Condition): Promise<Swapped<undefined>>
  create(place: Place, to: Replacement): Promise<Swapped<FileStats>>
  conflictAt(place: Place): Promise<Unswapped>
}>

async function isStill(place: Place, was: FileStats, version?: FileVersion): Promise<boolean> {
  try {
    const now = await lstat(fdPath(place.parent, place.name), { bigint: true })
    return (
      tokenOf(now).token === tokenOf(was).token &&
      (version === undefined || versionOf(now) === version)
    )
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

async function withdraw({ parent, name }: Place): Promise<void> {
  const sides = sideNames(name)
  for (const side of [sides.staged, sides.held])
    await unlink(fdPath(parent, side)).catch(() => undefined)
}

export function createFileSwap(
  options: Readonly<{
    close: CloseHandle
    onStep?: ((step: SwapStep) => Promise<void>) | undefined
  }>,
): FileSwap {
  const { close } = options
  const step = async (done: SwapStep) => options.onStep?.(done)

  async function stage(place: Place, to: Replacement, was?: FileStats): Promise<FileStats> {
    const path = fdPath(place.parent, sideNames(place.name).staged)
    const stat = await writeStaged(path, to, was, { close, onCreated: () => step('created') })
    await step('staged')
    return stat
  }

  const putInPlace = ({ parent, name }: Place) =>
    rename(fdPath(parent, sideNames(name).staged), fdPath(parent, name))

  async function present(place: Place): Promise<FileContent | null> {
    const file = await openedAt(place.parent, place.name)
    if (file === undefined) return null
    try {
      const { digest, executable } = await contentOf(file)
      return { digest, executable }
    } finally {
      await close(file)
    }
  }

  const conflictAt = async (place: Place): Promise<Unswapped> => {
    try {
      return { kind: 'conflict', present: await present(place) }
    } catch {
      return { kind: 'unknown' }
    }
  }

  /** Once the change is made its own names stay for whoever comes next, and what fails then is unknown. */
  async function change<T>(
    place: Place,
    make: (made: () => void) => Promise<Swapped<T>>,
  ): Promise<Swapped<T>> {
    let isMade = false
    try {
      const answer = await make(() => {
        isMade = true
      })
      if (!isMade) await withdraw(place)
      return answer
    } catch (error) {
      if (isMade) return { kind: 'unknown' }
      await withdraw(place)
      const reason = changeFailure(error)
      if (reason === 'unknown') return { kind: 'unknown' }
      return { kind: 'refused', reason: reason === 'unresolved' ? 'notFound' : reason }
    }
  }

  /** The held name keeps what was there in reach until it is known to be unchanged. */
  async function onContent(
    place: Place,
    was: FileStats,
    { expected, kept }: Condition,
    swap: () => Promise<void>,
  ): Promise<Swapped<undefined>> {
    const target = fdPath(place.parent, place.name)
    const held = fdPath(place.parent, sideNames(place.name).held)
    await link(target, held)
    await step('linked')
    const file = await open(held, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const content = await contentOf(file)
      const isWhatWasRead = tokenOf(content.stat).token === tokenOf(was).token
      if (!isWhatWasRead || !meets(content, expected) || !(await isStill(place, was)))
        return await conflictAt(place)
      await step('checked')
      await swap()
      await step('swapped')
      const isUnchanged = (await contentOf(file)).digest === expected.digest
      await step('rechecked')
      const aside = isUnchanged ? undefined : await kept.keep(file, await pathAt(place))
      await step('kept')
      await unlink(held)
      await step('released')
      return { kind: 'done', value: undefined, ...(aside && { kept: aside }) }
    } finally {
      await close(file)
    }
  }

  return {
    conflictAt,
    replace: (place, was, to, version) =>
      change(place, async made => {
        const staged = await stage(place, to, was)
        if (!(await isStill(place, was, version))) return conflictAt(place)
        await putInPlace(place)
        made()
        await step('swapped')
        return { kind: 'done', value: staged }
      }),
    replaceContent: (place, was, to, condition) =>
      change(place, async made => {
        const staged = await stage(place, to, was)
        const answer = await onContent(place, was, condition, async () => {
          await putInPlace(place)
          made()
        })
        return answer.kind === 'done' ? { ...answer, value: staged } : answer
      }),
    replaceStaged: (place, was, condition) =>
      change(place, made =>
        onContent(place, was, condition, async () => {
          await putInPlace(place)
          made()
        }),
      ),
    removeContent: (place, was, condition) =>
      change(place, made =>
        onContent(place, was, condition, async () => {
          await unlink(fdPath(place.parent, place.name))
          made()
        }),
      ),
    create: (place, to) =>
      change(place, async made => {
        const staged = await stage(place, to)
        const from = fdPath(place.parent, sideNames(place.name).staged)
        try {
          await link(from, fdPath(place.parent, place.name))
        } catch (error) {
          if (errorCode(error) === 'EEXIST') return conflictAt(place)
          throw error
        }
        made()
        await step('swapped')
        await unlink(from).catch(() => undefined)
        return { kind: 'done', value: staged }
      }),
  }
}
