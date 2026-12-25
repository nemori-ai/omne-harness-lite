import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, type FileHandle } from 'node:fs/promises'
import type { HeldDirectory, SwapWay } from '../content-swap/held-directory.ts'
import { tokenOf } from '../host-paths.ts'
import { opened, stepped } from '../content-swap/turn-work.ts'
import { strayed } from '../strays.ts'
import { syncNames } from '../sync-names.ts'
import { askOnce, type ChangeHelper } from './change-helper.ts'
import { withCode } from './errno.ts'
import { heldAs, heldKey, type HeldAs } from './held-as.ts'

const ASK_MOST_MS = 10_000
/** Less than what is left for a last word when a turn is given up. */
const SETTLE_MOST_MS = 500
const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY

/** Two spellings any volume takes for one name fold to one; some it tells apart do too, and only wait for each other. */
export const fold = (name: string) =>
  name
    .replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/gu, '')
    .normalize('NFD')
    .toLowerCase()
    .toUpperCase()
    .toLowerCase()
    .normalize('NFD')

function wayOf(word: string | undefined): SwapWay {
  if (word === undefined) throw withCode('ECANCELED', 'no helper says what the volume can do')
  return word === 'exchange' || word === 'link' ? word : undefined
}

export const swapWayAt = async (file: FileHandle): Promise<SwapWay> =>
  wayOf(await askOnce(helper => helper.call('way-of-3'), ASK_MOST_MS, file.fd))

const isAt = (path: string, id: string) =>
  lstat(path, { bigint: true }).then(
    found => tokenOf(found).token === id,
    () => false,
  )

type Place = Readonly<{
  here: string
  use<T>(does: (here: string) => Promise<T>): Promise<T>
  open(name: string, flags: number, mode?: number): Promise<FileHandle>
}>

/** A volume that finds a file by its number leads to a directory wherever it is; elsewhere it goes by its path,
 *  and is looked at before and after every use of it. */
async function placeOf(id: string, path: string): Promise<Place> {
  const byNumber = `/.vol/${id.replace(':', '/')}`
  if (await isAt(byNumber, id))
    return {
      here: byNumber,
      use: does => does(byNumber).finally(stepped),
      open: (name, flags, mode) =>
        open(`${byNumber}/${name}`, flags, mode).then(opened).finally(stepped),
    }
  const here = await realpath(path)
  const check = async () => {
    if (!(await isAt(here, id))) throw withCode('ESTALE', 'the directory is not where it was')
  }
  const use = async <T>(does: (here: string) => Promise<T>): Promise<T> => {
    await check()
    const done = await does(here)
    await check()
    stepped()
    return done
  }
  return {
    here,
    use,
    async open(name, flags, mode) {
      let file: FileHandle | undefined
      try {
        return await use(async () => {
          file = opened(await open(`${here}/${name}`, flags, mode))
          const { token } = tokenOf(await file.stat({ bigint: true }))
          if (await isAt(`${here}/${name}`, token)) return file
          throw withCode('ESTALE', 'the file is not where it was opened')
        })
      } catch (error) {
        if (file !== undefined && (flags & constants.O_CREAT) !== 0) strayed(`${here}/${name}`)
        await file?.close()
        throw error
      }
    },
  }
}

async function heldDirectory(
  directory: FileHandle,
  path: string,
  helper?: ChangeHelper,
): Promise<HeldDirectory> {
  const { token: id } = tokenOf(await directory.stat({ bigint: true }))
  const place = await placeOf(id, path)
  const { here } = place
  const held: HeldAs = { id, here, helper, isLeft: false }
  const change = async (call: string, ...fields: readonly string[]) => {
    if (held.helper === undefined)
      throw new TypeError(`${call}: a name is changed only in its turn`)
    return held.helper.call(call, id, here, ...fields).finally(stepped)
  }
  const done = async (call: string, ...fields: readonly string[]) => {
    await change(call, ...fields)
  }
  /** Asked in the change under way, or of a helper of its own. */
  const ask = (question: string) =>
    held.helper === undefined
      ? askOnce(helper => helper.call(question, id, here), ASK_MOST_MS)
      : held.helper.call(question, id, here).finally(stepped)
  const placed = ({ parent, name }: Readonly<{ parent: HeldDirectory; name: string }>) => {
    const to = heldAs(parent)
    return [to.id, to.here, name]
  }
  return {
    [heldKey]: held,
    here,
    movesAtOnce: true,
    fold,
    stat: () => directory.stat({ bigint: true }).finally(stepped),
    async whereabouts() {
      const named = await realpath(path).catch(() => undefined)
      stepped()
      if (named !== undefined && (await isAt(named, id))) return { path: named, isExact: true }
      const now = await ask('path').catch(() => undefined)
      return now === undefined
        ? { path, isExact: false }
        : { path: now, isExact: await isAt(now, id) }
    },
    names: () => place.use(at => readdir(at, { encoding: 'buffer' })),
    look: name => place.use(at => lstat(`${at}/${name}`, { bigint: true })),
    open: (name, flags, mode) => place.open(name, flags | constants.O_NOFOLLOW, mode),
    async enter(name) {
      const child = await place.open(name, directoryFlags | constants.O_NOFOLLOW)
      return heldDirectory(child, `${path}/${name}`, held.helper)
    },
    async makeDirectory(name) {
      let made: string | undefined
      try {
        await place.use(async at => {
          await mkdir(`${at}/${name}`)
          made = `${at}/${name}`
        })
      } catch (error) {
        if (made !== undefined) strayed(made)
        throw error
      }
    },
    removeDirectory: name => done('remove-directory', name),
    remove: name => done('remove', name),
    mayTake: name => done('may-take', name),
    loosen: name => done('loosen', name),
    copyTraits: (name, to) => done('copy-traits', name, to),
    addName: (name, second) => done('add-name', name, second),
    exchange: (name, other) => done('exchange', name, other),
    moveOver: (name, to) => done('move-over', name, ...placed(to)),
    async moveToFree(name, to) {
      await change('move-to-free', name, ...placed(to))
      return 'moved'
    },
    sync: () => syncNames(directory).finally(stepped),
    isSettled: async () => (await held.helper?.isSettled(SETTLE_MOST_MS)) ?? true,
    isLeft: () => held.isLeft,
    swapWay: async () => wayOf(await ask('way')),
    close: () => directory.close().finally(stepped),
  } as HeldDirectory
}

export async function hold(
  path: string,
  options: Readonly<{ followLast: boolean }>,
): Promise<HeldDirectory> {
  const flags = directoryFlags | (options.followLast ? 0 : constants.O_NOFOLLOW)
  const directory = await open(path, flags)
  try {
    return await heldDirectory(directory, path)
  } catch (error) {
    await directory.close()
    throw error
  }
}
