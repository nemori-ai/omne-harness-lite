import { randomBytes } from 'node:crypto'
import { linkSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const KEY_BYTES = 32

/** The caller token key, read once: made the first time, owner-only, the same file across restarts. */
// A file that cannot be read, has another length, or others may read gives no key: tokens answer unavailable.
export function callerTokenKey(file: string | undefined): () => Uint8Array | undefined {
  const key = file === undefined ? undefined : loaded(file)
  return () => key
}

function loaded(file: string): Uint8Array | undefined {
  try {
    made(file)
    if (process.platform !== 'win32' && (statSync(file).mode & 0o077) !== 0) return undefined
    const key = readFileSync(file)
    return key.length === KEY_BYTES ? new Uint8Array(key) : undefined
  } catch {
    return undefined
  }
}

/** Writes a new key beside the file and links it in place; a key another process made first is kept. */
function made(file: string): void {
  try {
    statSync(file)
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const staged = `${file}.${process.pid}.${randomBytes(6).toString('hex')}`
  writeFileSync(staged, randomBytes(KEY_BYTES), { mode: 0o600, flag: 'wx' })
  try {
    linkSync(staged, file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  } finally {
    unlinkSync(staged)
  }
}
