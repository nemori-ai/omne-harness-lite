import { constants } from 'node:fs'
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  rename,
  rmdir,
  statfs,
  unlink,
  type FileHandle,
} from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { HeldDirectory, Place, SwapWay } from '../content-swap/held-directory.ts'

export const descriptorPath = (file: FileHandle) => `/proc/self/fd/${file.fd}`

const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY

/** Local file systems only: what another machine wrote may not be seen in time. */
const LINKING: ReadonlyMap<bigint, string> = new Map([
  [0xef53n, 'ext2, ext3, ext4'],
  [0x58465342n, 'xfs'],
  [0x9123683en, 'btrfs'],
  [0x01021994n, 'tmpfs'],
  [0x794c7630n, 'overlayfs'],
  [0xf2f52010n, 'f2fs'],
  [0x2fc12fc1n, 'zfs'],
])

export async function swapWayAt(file: FileHandle): Promise<SwapWay> {
  const type = await statfs(descriptorPath(file), { bigint: true }).then(
    found => found.type,
    () => undefined,
  )
  return type !== undefined && LINKING.has(type) ? 'link' : undefined
}

const strictly = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function isExact(bytes: Buffer): boolean {
  try {
    const path = strictly.decode(bytes)
    return isAbsolute(path) && !path.endsWith(' (deleted)')
  } catch {
    return false
  }
}

const paths = new WeakMap<HeldDirectory, string>()

export function pathOf({ parent, name }: Place): string {
  const path = paths.get(parent)
  if (path === undefined) throw new TypeError('a directory held by another system')
  return `${path}/${name}`
}

function heldDirectory(directory: FileHandle): HeldDirectory {
  const here = descriptorPath(directory)
  const at = (name: string) => `${here}/${name}`
  const held: HeldDirectory = {
    stat: () => directory.stat({ bigint: true }),
    async whereabouts() {
      const bytes = await readlink(here, { encoding: 'buffer' }).catch(() => undefined)
      return bytes && { path: bytes.toString('utf8'), isExact: isExact(bytes) }
    },
    names: () => readdir(here, { encoding: 'buffer' }),
    look: name => lstat(at(name), { bigint: true }),
    open: (name, flags, mode) => open(at(name), flags | constants.O_NOFOLLOW, mode),
    enter: async name => heldDirectory(await open(at(name), directoryFlags | constants.O_NOFOLLOW)),
    async makeDirectory(name) {
      await mkdir(at(name))
    },
    removeDirectory: name => rmdir(at(name)),
    remove: name => unlink(at(name)),
    addName: (name, second) => link(at(name), at(second)),
    moveOver: (name, to) => rename(at(name), pathOf(to)),
    async moveToFree(name, to) {
      await link(at(name), pathOf(to))
      return 'linked'
    },
    swapWay: () => swapWayAt(directory),
    close: () => directory.close(),
  }
  paths.set(held, here)
  return held
}

export const hold = async (path: string, options: Readonly<{ followLast: boolean }>) =>
  heldDirectory(await open(path, directoryFlags | (options.followLast ? 0 : constants.O_NOFOLLOW)))
