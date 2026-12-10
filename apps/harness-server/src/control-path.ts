import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, rmdirSync } from 'node:fs'
import { userInfo } from 'node:os'
import { posix } from 'node:path'

export const CONTROL_SOCKET = 'control.sock'

export const SUN_PATH_BYTES: Partial<Record<NodeJS.Platform, number>> = { darwin: 104, linux: 108 }

const LONGEST_SOCKET = 'worker-64.sock'
const RUN_DIRECTORY = '.omne-run'

const digestOf = (stateRoot: string, length: number): string =>
  createHash('sha256').update(stateRoot).digest('hex').slice(0, length)

/** Where the sockets of a state directory are: in it while the longest of them fits the platform,
 *  else in a short directory of this user named after it. Every process works it out alike. */
export function socketDirectory(
  stateRoot: string,
  platform: NodeJS.Platform = process.platform,
  home: string = userInfo().homedir,
): string {
  const limit = (SUN_PATH_BYTES[platform] ?? 108) - 1
  if (Buffer.byteLength(posix.join(stateRoot, LONGEST_SOCKET)) <= limit) return stateRoot
  return posix.join(home, RUN_DIRECTORY, digestOf(stateRoot, 16))
}

/** Makes the short directory when the sockets live there, and refuses one that is not this user's alone. */
export function prepareSocketDirectory(stateRoot: string): void {
  if (process.platform === 'win32') return
  const directory = socketDirectory(stateRoot)
  if (directory === stateRoot) return
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const held = lstatSync(directory)
  const mine = held.isDirectory() && held.uid === process.getuid?.() && (held.mode & 0o077) === 0
  if (!mine) throw new Error(`${directory} is not a private directory of this user`)
}

/** The control port of a state directory: who can write there is the operator. */
export function controlPath(
  stateRoot: string,
  platform: NodeJS.Platform = process.platform,
  home?: string,
): string {
  if (platform !== 'win32')
    return posix.join(socketDirectory(stateRoot, platform, home), CONTROL_SOCKET)
  return `\\\\.\\pipe\\omne-control-${digestOf(stateRoot, 32)}`
}

/** Takes the short directory away once nothing is left in it; one that still holds a socket stays. */
export function releaseSocketDirectory(stateRoot: string): void {
  if (process.platform === 'win32') return
  const directory = socketDirectory(stateRoot)
  if (directory === stateRoot) return
  try {
    rmdirSync(directory)
  } catch {
    return
  }
}
