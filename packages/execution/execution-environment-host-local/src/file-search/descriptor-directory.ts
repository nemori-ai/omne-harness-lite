import type { FileHandle } from 'node:fs/promises'
import { readFlags, type HeldDirectory } from '../content-swap/held-directory.ts'
import { errorCode, tokenOf, typeOf, type CloseHandle } from '../host-paths.ts'
import { byBytes } from './names.ts'
import type { SearchedDirectory, Unread } from './walk.ts'

const CHUNK = 64 * 1024

export type EntryNames = Readonly<{ names: readonly string[]; undecodable: readonly string[] }>

export async function entryNames(directory: HeldDirectory): Promise<EntryNames> {
  const names: string[] = []
  const undecodable: string[] = []
  for (const entry of await directory.names()) {
    const text = entry.toString('utf8')
    if (Buffer.from(text, 'utf8').equals(entry)) names.push(text)
    else undecodable.push(text)
  }
  return { names: names.sort(byBytes), undecodable }
}

/** What the failure of one entry means to the list or the search it is in. */
export function unreadOf(error: unknown): Unread {
  const code = errorCode(error)
  if (code === 'ENOENT') return 'gone'
  return code === 'ELOOP' ? 'link' : 'unreadable'
}

async function readUpTo(
  file: FileHandle,
  size: number,
  most: number,
): Promise<Uint8Array | 'tooLarge'> {
  let bytes = Buffer.allocUnsafe(size + 1)
  let length = 0
  for (;;) {
    const { bytesRead } = await file.read(bytes, length)
    length += bytesRead
    if (length > most) return 'tooLarge'
    if (bytesRead === 0) return bytes.subarray(0, length)
    if (length === bytes.length) bytes = Buffer.concat([bytes, Buffer.allocUnsafe(CHUNK)])
  }
}

export type DescriptorSearch = Readonly<{
  close: CloseHandle
  /** Whether files with a second name are left out: one of the names may be outside the root. */
  unshared: boolean
  device: bigint
}>

/** A directory of a search: everything is asked of the open directory, never of a path. */
export function descriptorDirectory(
  directory: HeldDirectory,
  listed: EntryNames,
  search: DescriptorSearch,
): SearchedDirectory {
  return {
    ...listed,
    close: () => search.close(directory),
    async look(name) {
      try {
        const stat = await directory.look(name)
        return { object: tokenOf(stat), type: typeOf(stat) }
      } catch (error) {
        return unreadOf(error)
      }
    },
    async read(name, maxBytes) {
      let file: FileHandle
      try {
        file = await directory.open(name, readFlags)
      } catch (error) {
        return unreadOf(error)
      }
      try {
        const stat = await file.stat({ bigint: true })
        if (!stat.isFile()) return 'unreadable'
        if (search.unshared && stat.nlink > 1n) return 'shared'
        const size = Number(stat.size)
        return size > maxBytes ? 'tooLarge' : await readUpTo(file, size, maxBytes)
      } catch {
        return 'unreadable'
      } finally {
        await search.close(file)
      }
    },
    async enter(name) {
      let child: HeldDirectory
      try {
        child = await directory.enter(name)
      } catch (error) {
        return unreadOf(error)
      }
      try {
        if ((await child.stat()).dev === search.device)
          return descriptorDirectory(child, await entryNames(child), search)
      } catch {
        await search.close(child)
        return 'unreadable'
      }
      await search.close(child)
      return 'otherVolume'
    },
  }
}
