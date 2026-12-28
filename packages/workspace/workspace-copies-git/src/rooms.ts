import { randomUUID } from 'node:crypto'
import { constants, copyFile, lstat, readdir, rename, rm } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { missing, nameOf } from './private-repository.ts'

/** A copy has a room of its own, `<copies>/<copy>`: its directory and what is kept of it. One laid out or taken away is beside that, and one rename moves all of it. */
export const roomOf = (directory: string): string => dirname(directory)

const [COMING, GOING] = ['.coming~', '.going~']
const KEPT = '.omne-'

export type Kept = 'index' | 'left-out' | 'registration'
/** Of a directory of somebody else it is kept in `place`, for nothing is written beside that. */
export const keptOf = (places: Places, directory: string, what: Kept): string =>
  isCopy(places, directory)
    ? join(roomOf(directory), `${KEPT}${what}`)
    : join(places.place, what, nameOf(directory))

type Places = Readonly<{ place: string; copiesDirectory: string }>
export function isCopy({ copiesDirectory }: Places, directory: string): boolean {
  const way = relative(copiesDirectory, directory).split(sep)
  return way.length === 2 && way[0] !== '..' && !isAbsolute(way[0]!)
}

/** Of which copy the room is, or was. */
export function copyIn(room: string): string {
  const name = basename(room)
  return name.startsWith(COMING) || name.startsWith(GOING) ? name.split('~')[1]! : name
}
export const isAtItsPlace = (room: string): boolean => copyIn(room) === basename(room)

export const besideOf = (directory: string, token: string): string => {
  const room = roomOf(directory)
  return join(dirname(room), `${COMING}${copyIn(room)}~${token}`, basename(directory))
}

export async function roomsBeside(directory: string): Promise<readonly string[]> {
  const room = roomOf(directory)
  if (!isAtItsPlace(room)) return []
  const names = (await readdir(dirname(room)).catch(missing)) ?? []
  const those = [COMING, GOING].map(kind => `${kind}${copyIn(room)}~`)
  return names.filter(name => those.some(each => name.startsWith(each)))
}

/** Taken by one alone, whoever else wants it. Null: another took it, or moved in with it. */
export async function claimed(room: string): Promise<string | null> {
  const going = join(dirname(room), `${GOING}${copyIn(room)}~${randomUUID()}`)
  return rename(room, going).then(() => going, missing)
}

/** The number of an inode is given again at once to a directory made after it, so the time it was made counts too. */
export const identityOf = async (path: string): Promise<string | null> => {
  const found = await lstat(path, { bigint: true }).catch(missing)
  return found === null ? null : `${found.dev}:${found.ino}:${found.birthtimeNs}`
}

/** Also from one disk to another. */
export async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    const beside = `${to}.${randomUUID()}`
    await copyFile(from, beside, constants.COPYFILE_FICLONE)
    await rename(beside, to)
    await rm(from, { force: true })
  }
}
