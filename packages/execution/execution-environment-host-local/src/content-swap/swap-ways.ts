import type { FileHandle } from 'node:fs/promises'
import type {
  ExpectedContent,
  FacilityReason,
  FileContent,
  FileKeptRef,
  FileSetAside,
  FileVersion,
} from '@omne-harness/execution-environment-contract'
import { errorCode, versionOf, type CloseHandle, type FileStats } from '../host-paths.ts'
import { contentOf, digestOf, isExecutable, meets } from './file-content.ts'
import { readFlags, type Place, type SwapWay } from './held-directory.ts'
import type { KeptFiles } from './kept-files.ts'
import { isSame, openedAt, pathAt, statAt } from './places.ts'
import { putAt, readableAt, type SideClearing } from './side-clearing.ts'
import { sideNames } from './side-names.ts'
import { landed } from './turn-work.ts'
import { renameInPlace, setBeside, withExecutable, type Replacement } from './staged-file.ts'

/** `linked` and `named` are of the two ways: what was there has a second name, or what is to be there has the held one. */
export type SwapStep =
  | 'created'
  | 'staged'
  | 'linked'
  | 'checked'
  | 'named'
  | 'swapped'
  | 'found'
  | 'kept'
  | 'released'
  | 'returned'

export type Unswapped =
  | Readonly<{ kind: 'conflict'; present: FileContent | null; kept?: FileKeptRef }>
  | Readonly<{ kind: 'refused'; reason: FacilityReason }>
  | (Readonly<{ kind: 'unknown' }> & FileSetAside)

export type Swapped<T> = Readonly<{ kind: 'done'; value: T; kept?: FileKeptRef }> | Unswapped

export type Condition = Readonly<{
  expected: ExpectedContent
  kept: KeptFiles
  by: NonNullable<SwapWay>
}>

export type Staged = Readonly<{ stat: FileStats; bytes: Uint8Array }>

export async function isStill(
  place: Place,
  was: FileStats,
  version?: FileVersion,
): Promise<boolean> {
  const now = await statAt(place)
  return (
    now !== undefined && isSame(now, was) && (version === undefined || versionOf(now) === version)
  )
}

export const besides = ({ parent, name }: Place) => {
  const { staged, held } = sideNames(name, parent.fold)
  return { staged: { parent, name: staged }, held: { parent, name: held } }
}

export type Own = { staged?: FileStats; held?: FileStats; isMade: boolean }

export async function conflictOf(place: Place, close: CloseHandle): Promise<Unswapped> {
  try {
    const file = await openedAt(place)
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

async function giveMode(
  place: Place,
  staged: FileStats,
  mode: number,
  close: CloseHandle,
): Promise<void> {
  const file = await openedAt(place)
  if (file === undefined) return
  try {
    if (isSame(await file.stat({ bigint: true }), staged)) await file.chmod(mode)
  } finally {
    await close(file)
  }
}

const permissionsOf = (stat: FileStats) => stat.mode & 0o777n

async function holds(
  { place, was, condition: { expected } }: Taking,
  file: FileHandle,
): Promise<boolean> {
  const content = await contentOf(file)
  return isSame(content.stat, was) && meets(content, expected) && (await isStill(place, was))
}

export type Taking = Readonly<{
  place: Place
  was: FileStats
  condition: Condition
  own: Own
  follow?: (late: FileStats) => Promise<void>
}>

type Ways = Readonly<{
  close: CloseHandle
  clearing: SideClearing
  step(done: SwapStep): Promise<void>
}>

async function made({ step }: Ways, own: Own): Promise<void> {
  own.isMade = true
  await step('swapped')
}

const unsettled = (kept: FileKeptRef | undefined, leftover?: FileKeptRef): Unswapped => ({
  kind: 'unknown',
  ...(kept && { kept }),
  ...(leftover && { leftover }),
})

/** Told of as soon as it is there: the change may never come to its end. */
function tellKept({ clearing }: Ways, path: string, kept: FileKeptRef | undefined): void {
  if (kept === undefined) return
  landed({ path, kept }, 'kept')
  clearing.tell({ path, kept })
}

/** The held name keeps what was there in reach until all that was written into it is known or set aside. */
async function account(
  ways: Ways,
  { place, was, condition: { expected, kept }, follow }: Taking,
  file: FileHandle,
): Promise<Swapped<undefined>> {
  const path = await pathAt(place)
  const { digest: known } = expected
  const { kept: aside, isAll } = await kept.keepAll(file, { path, known, onStep: ways.step })
  tellKept(ways, path, aside)
  try {
    if (isAll) {
      const late = await file.stat({ bigint: true })
      if (isSame(late, was) && permissionsOf(late) !== permissionsOf(was)) await follow?.(late)
      await place.parent.remove(besides(place).held.name)
      await ways.step('released')
      await place.parent.sync()
      return { kind: 'done', value: undefined, ...(aside && { kept: aside }) }
    }
  } catch {}
  return unsettled(aside)
}

async function byLink(
  ways: Ways,
  taking: Taking,
  swap: () => Promise<void>,
): Promise<Swapped<undefined>> {
  const { place, own } = taking
  const { held } = besides(place)
  await place.parent.addName(place.name, held.name)
  own.held = await place.parent.look(held.name)
  await ways.step('linked')
  const file = await place.parent.open(held.name, readFlags)
  try {
    if (!(await holds(taking, file))) return await conflictOf(place, ways.close)
    await ways.step('checked')
    await swap()
    await made(ways, own)
    return await account(ways, taking, file)
  } finally {
    await ways.close(file)
  }
}

/** Checks what is at the name, takes what is there by then, and only then looks at what that was. */
async function byTaking(
  ways: Ways,
  taking: Taking,
  take: () => Promise<void>,
  putBack: () => Promise<Unswapped>,
): Promise<Swapped<undefined>> {
  const { place, own } = taking
  const file = await openedAt(place)
  if (file === undefined) return conflictOf(place, ways.close)
  try {
    if (!(await holds(taking, file))) return await conflictOf(place, ways.close)
    await ways.step('checked')
  } finally {
    await ways.close(file)
  }
  try {
    await take()
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return conflictOf(place, ways.close)
    throw error
  }
  await made(ways, own)
  const taken = await readableAt(besides(place).held)
  if (taken === undefined) return { kind: 'unknown' }
  if (taken === 'odd') return putBack()
  try {
    const { nlink } = await taken.stat({ bigint: true })
    return nlink > 1n ? await putBack() : await account(ways, taking, taken)
  } finally {
    await ways.close(taken)
  }
}

/** What another has at the name by now stays; what is held is put where whoever comes next would put it. */
async function leaveToOthers(
  { clearing }: Ways,
  { parent, name }: Place,
  kept?: FileKeptRef,
): Promise<Unswapped> {
  const { leftover } = await clearing.clear({ parent, sides: sideNames(name, parent.fold) })
  return unsettled(kept, leftover[0]?.kept)
}

async function isBack({ step, close }: Ways, place: Place, kept?: FileKeptRef): Promise<Unswapped> {
  await step('returned')
  await place.parent.sync()
  const now = await conflictOf(place, close)
  if (kept === undefined)
    return now.kind === 'conflict' ? now : { kind: 'refused', reason: 'conflict' }
  return { kind: 'conflict', present: now.kind === 'conflict' ? now.present : null, kept }
}

const returnHeld = async (ways: Ways, place: Place): Promise<Unswapped> =>
  (await putAt(besides(place).held, place)) ? isBack(ways, place) : leaveToOthers(ways, place)

/** The new content was in sight for a moment, so it goes by what is in it now, not by being the one made here. */
async function takeBack(
  ways: Ways,
  { place, condition: { kept } }: Taking,
  staged: Staged,
): Promise<Unswapped> {
  const { held } = besides(place)
  const back = await readableAt(held)
  if (back === undefined || back === 'odd') return leaveToOthers(ways, place)
  let aside: FileKeptRef | undefined
  try {
    if (!isSame(await back.stat({ bigint: true }), staged.stat))
      return await leaveToOthers(ways, place)
    const [path, known] = [await pathAt(place), digestOf(staged.bytes)]
    const all = await kept.keepAll(back, { path, known })
    aside = all.kept
    tellKept(ways, path, aside)
    if (!all.isAll) return await leaveToOthers(ways, place, aside)
    await held.parent.remove(held.name)
    return await isBack(ways, place, aside)
  } catch {
    return unsettled(aside)
  } finally {
    await ways.close(back)
  }
}

async function exchangeBack(ways: Ways, taking: Taking, staged: Staged): Promise<Unswapped> {
  const { place } = taking
  const now = await statAt(place)
  if (now === undefined) return returnHeld(ways, place)
  if (!isSame(now, staged.stat)) return leaveToOthers(ways, place)
  try {
    await place.parent.exchange(besides(place).held.name, place.name)
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
    return returnHeld(ways, place)
  }
  return takeBack(ways, taking, staged)
}

const byExchange = (ways: Ways, taking: Taking, staged: Staged): Promise<Swapped<undefined>> =>
  byTaking(
    ways,
    taking,
    async () => {
      const { place, own } = taking
      await setBeside(place, staged.stat)
      delete own.staged
      own.held = staged.stat
      await ways.step('named')
      await place.parent.exchange(besides(place).held.name, place.name)
    },
    () => exchangeBack(ways, taking, staged),
  )

export function putOver(
  ways: Ways,
  taking: Taking,
  staged: Staged,
  executable: Replacement['executable'],
): Promise<Swapped<undefined>> {
  const { place, condition } = taking
  const following: Taking = {
    ...taking,
    follow(late) {
      const asked = isExecutable(late) === isExecutable(taking.was) ? executable : undefined
      return giveMode(place, staged.stat, withExecutable(late.mode, asked), ways.close)
    },
  }
  return condition.by === 'exchange'
    ? byExchange(ways, following, staged)
    : byLink(ways, following, () => renameInPlace(place, staged.stat))
}

export async function takeAway(ways: Ways, taking: Taking): Promise<Swapped<undefined>> {
  const { place } = taking
  const { parent, name } = place
  if (!parent.movesAtOnce) return byLink(ways, taking, () => parent.remove(name))
  await parent.mayTake(name)
  return byTaking(
    ways,
    taking,
    async () => {
      await parent.moveToFree(name, besides(place).held)
    },
    () => returnHeld(ways, place),
  )
}
