import type { FileVersion } from '@omne-harness/execution-environment-contract'
import { changeFailure, errorCode, type CloseHandle, type FileStats } from '../host-paths.ts'
import type { Place } from './held-directory.ts'
import { statAt } from './places.ts'
import type { SideClearing } from './side-clearing.ts'
import {
  moveInPlace,
  renameInPlace,
  unlinkOwn,
  writeStaged,
  type Replacement,
} from './staged-file.ts'
import {
  besides,
  conflictOf,
  isStill,
  putOver,
  takeAway,
  type Condition,
  type Own,
  type Staged,
  type Swapped,
  type SwapStep,
  type Unswapped,
} from './swap-ways.ts'

export type { Condition, SwapStep, Unswapped } from './swap-ways.ts'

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
    staged: Staged,
    condition: Condition,
  ): Promise<Swapped<undefined>>
  removeContent(place: Place, was: FileStats, condition: Condition): Promise<Swapped<undefined>>
  create(place: Place, to: Replacement): Promise<Swapped<FileStats>>
  conflictAt(place: Place): Promise<Unswapped>
}>

async function withdraw(place: Place, { staged, held }: Own): Promise<void> {
  const sides = besides(place)
  if (staged) await unlinkOwn(sides.staged, staged).catch(() => undefined)
  if (held) await unlinkOwn(sides.held, held).catch(() => undefined)
}

export function createFileSwap(
  options: Readonly<{
    close: CloseHandle
    clearing: SideClearing
    onStep?: ((step: SwapStep) => Promise<void>) | undefined
  }>,
): FileSwap {
  const { close, clearing } = options
  const step = async (done: SwapStep) => options.onStep?.(done)
  const conflictAt = (place: Place) => conflictOf(place, close)
  const ways = { close, clearing, step }

  async function stage(place: Place, to: Replacement, was: FileStats | undefined, own: Own) {
    const onCreated = async (created: FileStats) => {
      own.staged = created
      await step('created')
    }
    const onLeft = (left: FileStats) => void (own.staged = left)
    const like = was && { name: place.name, stat: was }
    const stat = await writeStaged(besides(place).staged, to, like, { close, onCreated, onLeft })
    await step('staged')
    return stat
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

  /** A file system that offers no way to swap may number a file anew with its name. */
  async function placedAt(place: Place, staged: FileStats): Promise<FileStats> {
    if ((await place.parent.swapWay()) !== undefined) return staged
    return (await statAt(place)) ?? staged
  }

  return {
    conflictAt,
    replace: (place, was, to, version) =>
      change(place, async own => {
        await place.parent.mayTake(place.name)
        const staged = await stage(place, to, was, own)
        if (!(await isStill(place, was, version))) return conflictAt(place)
        await renameInPlace(place, staged)
        own.isMade = true
        await step('swapped')
        await place.parent.sync()
        return { kind: 'done', value: await placedAt(place, staged) }
      }),
    replaceContent: (place, was, to, condition) =>
      change(place, async own => {
        await place.parent.mayTake(place.name)
        const stat = await stage(place, to, was, own)
        const staged = { stat, bytes: to.bytes }
        const answer = await putOver(ways, { place, was, condition, own }, staged, to.executable)
        return answer.kind === 'done' ? { ...answer, value: stat } : answer
      }),
    replaceStaged: (place, was, staged, condition) =>
      change(place, own => {
        own.staged = staged.stat
        return putOver(ways, { place, was, condition, own }, staged, undefined)
      }),
    removeContent: (place, was, condition) =>
      change(place, own => takeAway(ways, { place, was, condition, own })),
    create: (place, to) =>
      change(place, async own => {
        if ((await statAt(place)) !== undefined) return conflictAt(place)
        const staged = await stage(place, to, undefined, own)
        await place.parent.mayTake(besides(place).staged.name)
        try {
          await moveInPlace(place, staged)
        } catch (error) {
          if (errorCode(error) === 'EEXIST') return conflictAt(place)
          throw error
        }
        own.isMade = true
        await step('swapped')
        await withdraw(place, { staged, isMade: true })
        await place.parent.sync()
        return { kind: 'done', value: staged }
      }),
  }
}
