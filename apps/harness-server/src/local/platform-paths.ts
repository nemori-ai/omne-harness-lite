import { createHash } from 'node:crypto'
import { controlPath, socketDirectory, SUN_PATH_BYTES } from '../control-path.ts'
import { STATE_LOCK_FILE } from '../state-lock.ts'
import { pathsOf } from './locations.ts'

export type ProcessRole = 'single' | 'daemon' | 'storage' | 'worker'

export type RolePaths = Readonly<{
  role: ProcessRole
  stateRoot: string
  db: string
  socket: string
  lock: string | null
  log: string
}>

/** The state directory cannot hold this role within the platform's path limits. */
export class PathRefused extends Error {}

const PIPE_CHARS = 256
const FILE_CHARS = 260
const DOMAIN_FILE = `${'0'.repeat(64)}.sqlite`

export function rolePaths(
  input: Readonly<{
    stateRoot: string
    role: ProcessRole
    slot?: number
    platform?: NodeJS.Platform
    /** Where the short socket directory goes when the state directory is too long; the user's home. */
    home?: string
  }>,
): RolePaths {
  const platform = input.platform ?? process.platform
  const path = pathsOf(platform)
  const { stateRoot, role, slot } = input
  if (role === 'worker' && (slot === undefined || !Number.isSafeInteger(slot) || slot < 0))
    throw new PathRefused('role worker needs a slot number')
  if (role !== 'worker' && slot !== undefined) throw new PathRefused(`role ${role} takes no slot`)
  const suffix = role === 'worker' ? `-${String(slot)}` : ''
  const socket = socketOf(role, stateRoot, suffix, platform, input.home)
  const lock = role === 'single' || role === 'daemon' ? path.join(stateRoot, STATE_LOCK_FILE) : null
  const db = path.join(stateRoot, 'storage')
  const log = path.join(stateRoot, 'logs', `${role}${suffix}.log`)
  check(platform, { socket, lock, db, log, domain: path.join(db, 'domains', DOMAIN_FILE) })
  return { role, stateRoot, db, socket, lock, log }
}

function socketOf(
  role: ProcessRole,
  stateRoot: string,
  suffix: string,
  platform: NodeJS.Platform,
  home: string | undefined,
): string {
  if (role === 'single' || role === 'daemon') return controlPath(stateRoot, platform, home)
  if (platform !== 'win32')
    return pathsOf(platform).join(
      socketDirectory(stateRoot, platform, home),
      `${role}${suffix}.sock`,
    )
  const digest = createHash('sha256').update(stateRoot).digest('hex').slice(0, 32)
  return `\\\\.\\pipe\\omne-${role}${suffix}-${digest}`
}

function check(
  platform: NodeJS.Platform,
  files: Readonly<{ socket: string; lock: string | null; db: string; log: string; domain: string }>,
): void {
  if (platform === 'win32') {
    if (files.socket.length > PIPE_CHARS - 1)
      throw new PathRefused(
        `state-root too long: the control channel name is ${String(files.socket.length)} characters, over the ${String(PIPE_CHARS - 1)}-character limit of a named pipe; choose a shorter state directory`,
      )
    for (const [name, file] of Object.entries(files))
      if (file !== null && file.length > FILE_CHARS - 1)
        throw new PathRefused(
          `state-root too long: the ${name} path is ${String(file.length)} characters, over the ${String(FILE_CHARS - 1)}-character limit (MAX_PATH); choose a shorter state directory`,
        )
    return
  }
  const limit = SUN_PATH_BYTES[platform] ?? 108
  const bytes = Buffer.byteLength(files.socket)
  if (bytes > limit - 1)
    throw new PathRefused(
      `state-root too long: the control channel path is ${String(bytes)} bytes, over the ${String(limit - 1)}-byte sun_path limit of ${platform}; choose a shorter state directory`,
    )
}
