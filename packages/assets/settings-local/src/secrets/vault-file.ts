import { closeSync, fstatSync, openSync, readFileSync, statSync, type BigIntStats } from 'node:fs'
import { loadState, type SecretState } from './records.ts'

export type UnavailableCause = 'missing' | 'corrupt' | 'io' | 'key' | 'unprotected'

export type FileRead<Cause extends UnavailableCause = 'missing' | 'corrupt' | 'io'> =
  | Readonly<{ kind: 'state'; state: SecretState }>
  | Readonly<{ kind: 'unavailable'; cause: Cause }>

export function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined
}

function parsedState(text: string): FileRead {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { kind: 'unavailable', cause: 'corrupt' }
  }
  const loaded = loadState(parsed)
  return loaded ? { kind: 'state', state: loaded } : { kind: 'unavailable', cause: 'corrupt' }
}

const identityOf = ({ dev, ino, size, mtimeNs, ctimeNs }: BigIntStats): string =>
  [dev, ino, size, mtimeNs, ctimeNs].join()

// A second change this soon after one may carry the same times, so a file changed that recently is read each time.
const TIMES_TELL_APART_MS = 2_000

function longUnchanged({ mtimeMs, ctimeMs }: BigIntStats): boolean {
  const now =
    /* wall-clock: operation-timing -- Compare with the times the file system wrote. */ Date.now()
  const changed = Number(mtimeMs > ctimeMs ? mtimeMs : ctimeMs)
  return now - changed > TIMES_TELL_APART_MS
}

type Identified = Readonly<{ read: FileRead; identity: string | null }>

function readIdentified(path: string): Identified {
  let fd: number | undefined
  try {
    fd = openSync(path, 'r')
    const before = fstatSync(fd, { bigint: true })
    const text = readFileSync(fd, 'utf8')
    const identity = identityOf(before)
    const still = identityOf(fstatSync(fd, { bigint: true })) === identity
    return { read: parsedState(text), identity: still && longUnchanged(before) ? identity : null }
  } catch (error: unknown) {
    const cause = errorCode(error) === 'ENOENT' ? 'missing' : 'io'
    return { read: { kind: 'unavailable', cause }, identity: null }
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

export const readVaultFile = (path: string): FileRead => readIdentified(path).read

/** Reads the file as it is at each call; the bytes are read again unless the file is the very one read before. */
export function vaultFileReader(path: string): () => FileRead {
  let kept: Readonly<{ identity: string; read: FileRead }> | null = null
  const unchanged = (): boolean => {
    try {
      return kept !== null && identityOf(statSync(path, { bigint: true })) === kept.identity
    } catch {
      return false
    }
  }
  return () => {
    if (kept !== null && unchanged()) return kept.read
    const { read, identity } = readIdentified(path)
    // Secrets stored as they are do not stay in memory between two calls; sealed ones may.
    const sealed = read.kind === 'state' && read.state.protection !== 'none'
    kept = sealed && identity !== null ? { identity, read } : null
    return read
  }
}
