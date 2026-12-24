import { constants } from 'node:fs'
import { link, lstat, open, unlink } from 'node:fs/promises'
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
import { openedAt, pathAt, statAt, type Place } from './name-guard.ts'
import { sideNames } from './side-names.ts'
import {
  linkInPlace,
  renameInPlace,
  unlinkOwn,
  withExecutable,
  writeStaged,
  type Replacement,
} from './staged-file.ts'

export type SwapStep =
  | 'created'
  | 'staged'
  | 'linked'
  | 'checked'
  | 'swapped'
  | 'found'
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
  replaceStaged(
    place: Place,
    was: FileStats,
    staged: FileStats,
    condition: Condition,
  ): Promise<Swapped<undefined>>
  removeContent(place: Place, was: FileStats, condition: Condition): Promise<Swapped<undefined>>
  create(place: Place, to: Replacement): Promise<Swapped<FileStats>>
  conflictAt(place: Place): Promise<Unswapped>
}>

async function isStill(place: Place, was: FileStats, version?: FileVersion): Promise<boolean> {
  const now = await statAt(place)
  return (
    now !== undefined &&
    tokenOf(now).token === tokenOf(was).token &&
    (version === undefined || versionOf(now) === version)
  )
}

/** What a change has made beside the name so far, and nobody else. */
type Own = { staged?: FileStats; held?: FileStats; isMade: boolean }

async function withdraw({ parent, name }: Place, { staged, held }: Own): Promise<void> {
  const sides = sideNames(name)
  if (staged) await unlinkOwn(fdPath(parent, sides.staged), staged).catch(() => undefined)
  if (held) await unlinkOwn(fdPath(parent, sides.held), held).catch(() => undefined)
}

const permissionsOf = (stat: FileStats) => stat.mode & 0o777n

export function createFileSwap(
  options: Readonly<{
    close: CloseHandle
    onStep?: ((step: SwapStep) => Promise<void>) | undefined
  }>,
): FileSwap {
  const { close } = options
  const step = async (done: SwapStep) => options.onStep?.(done)

  async function stage(place: Place, to: Replacement, was: FileStats | undefined, own: Own) {
    const path = fdPath(place.parent, sideNames(place.name).staged)
    const onCreated = async (created: FileStats) => {
      own.staged = created
      await step('created')
    }
    const stat = await writeStaged(path, to, was, { close, onCreated })
    await step('staged')
    return stat
  }

  /** The content at the name now, none when nothing is there. What is no file has none to tell. */
  async function conflictAt(place: Place): Promise<Unswapped> {
    try {
      const file = await openedAt(place.parent, place.name)
      if (file === undefined) return { kind: 'conflict', present: null }
      try {
        if (!(await file.stat()).isFile()) return { kind: 'refused', reason: 'conflict' }
        const { digest, executable } = await contentOf(file)
        return { kind: 'conflict', present: { digest, executable } }
      } finally {
        await close(file)
      }
    } catch (error) {
      return errorCode(error) === 'ELOOP'
        ? { kind: 'refused', reason: 'conflict' }
        : { kind: 'unknown' }
    }
  }

  /** Once the change is made its own names stay for whoever comes next, and what fails then is unknown. */
  async function change<T>(
    place: Place,
    make: (own: Own) => Promise<Swapped<T>>,
  ): Promise<Swapped<T>> {
    const own: Own = { isMade: false }
    try {
      const answer = await make(own)
      if (!own.isMade) await withdraw(place, own)
      return answer
    } catch (error) {
      if (own.isMade) return { kind: 'unknown' }
      await withdraw(place, own)
      const reason = changeFailure(error)
      if (reason === 'unknown') return { kind: 'unknown' }
      return { kind: 'refused', reason: reason === 'unresolved' ? 'notFound' : reason }
    }
  }

  type Exchange = Readonly<{
    swap(): Promise<void>
    /** Gives what is there now the permissions the file before it was given meanwhile. */
    follow?(late: FileStats): Promise<void>
  }>

  /** The held name keeps what was there in reach until all that was written into it is known or set aside. */
  async function onContent(
    place: Place,
    was: FileStats,
    { expected, kept }: Condition,
    { own, swap, follow }: Exchange & Readonly<{ own: Own }>,
  ): Promise<Swapped<undefined>> {
    const held = fdPath(place.parent, sideNames(place.name).held)
    await link(fdPath(place.parent, place.name), held)
    own.held = await lstat(held, { bigint: true })
    await step('linked')
    const file = await open(held, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const content = await contentOf(file)
      const isWhatWasRead = tokenOf(content.stat).token === tokenOf(was).token
      if (!isWhatWasRead || !meets(content, expected) || !(await isStill(place, was)))
        return await conflictAt(place)
      await step('checked')
      await swap()
      own.isMade = true
      await step('swapped')
      const path = await pathAt(place)
      const { digest: known } = expected
      const { kept: aside, isAll } = await kept.keepAll(file, { path, known, onStep: step })
      if (!isAll) return { kind: 'unknown' }
      const late = await file.stat({ bigint: true })
      if (permissionsOf(late) !== permissionsOf(was)) await follow?.(late)
      await unlink(held)
      await step('released')
      return { kind: 'done', value: undefined, ...(aside && { kept: aside }) }
    } finally {
      await close(file)
    }
  }

  async function giveMode(place: Place, staged: FileStats, mode: number): Promise<void> {
    const file = await openedAt(place.parent, place.name)
    if (file === undefined) return
    try {
      if (tokenOf(await file.stat({ bigint: true })).token === tokenOf(staged).token)
        await file.chmod(mode)
    } finally {
      await close(file)
    }
  }

  const putting = (
    place: Place,
    staged: FileStats,
    executable: Replacement['executable'],
  ): Exchange => ({
    swap: () => renameInPlace(place, staged),
    follow: late => giveMode(place, staged, withExecutable(late.mode, executable)),
  })

  return {
    conflictAt,
    replace: (place, was, to, version) =>
      change(place, async own => {
        const staged = await stage(place, to, was, own)
        if (!(await isStill(place, was, version))) return conflictAt(place)
        await renameInPlace(place, staged)
        own.isMade = true
        await step('swapped')
        return { kind: 'done', value: staged }
      }),
    replaceContent: (place, was, to, condition) =>
      change(place, async own => {
        const staged = await stage(place, to, was, own)
        const exchange = putting(place, staged, to.executable)
        const answer = await onContent(place, was, condition, { ...exchange, own })
        return answer.kind === 'done' ? { ...answer, value: staged } : answer
      }),
    replaceStaged: (place, was, staged, condition) =>
      change(place, own => {
        own.staged = staged
        return onContent(place, was, condition, { ...putting(place, staged, undefined), own })
      }),
    removeContent: (place, was, condition) =>
      change(place, own =>
        onContent(place, was, condition, {
          own,
          swap: () => unlink(fdPath(place.parent, place.name)),
        }),
      ),
    create: (place, to) =>
      change(place, async own => {
        if ((await statAt(place)) !== undefined) return conflictAt(place)
        const staged = await stage(place, to, undefined, own)
        try {
          await linkInPlace(place, staged)
        } catch (error) {
          if (errorCode(error) === 'EEXIST') return conflictAt(place)
          throw error
        }
        own.isMade = true
        await step('swapped')
        await withdraw(place, { staged, isMade: true })
        return { kind: 'done', value: staged }
      }),
  }
}
