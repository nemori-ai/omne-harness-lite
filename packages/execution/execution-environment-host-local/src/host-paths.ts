import type { BigIntStats } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type {
  FacilityReason,
  FacilityResult,
  FileEffect,
  FileInformation,
  FileVersion,
  ObjectToken,
} from '@omne-harness/execution-environment-contract'
import type { HeldDirectory } from './content-swap/held-directory.ts'

export type FileStats = Pick<
  BigIntStats,
  | 'dev'
  | 'ino'
  | 'mode'
  | 'nlink'
  | 'uid'
  | 'gid'
  | 'size'
  | 'mtimeMs'
  | 'mtimeNs'
  | 'ctimeNs'
  | 'birthtimeNs'
  | 'isFile'
  | 'isDirectory'
  | 'isSymbolicLink'
>

export type Failure = 'unresolved' | 'unknown' | FacilityReason

export type Outcome<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; failure: Failure }>

export type CloseHandle = (
  handle: Readonly<{ close(): Promise<void>; isLeft?(): boolean }>,
) => Promise<void>

export const ok = <T>(value: T): Outcome<T> => ({ ok: true, value })
export const fail = (failure: Failure): Outcome<never> => ({ ok: false, failure })

export const openCodes: Readonly<Record<string, Failure>> = {
  ENOENT: 'unresolved',
  ENOTDIR: 'notDirectory',
  ELOOP: 'unsupported',
  EMLINK: 'unsupported',
  EISDIR: 'unsupported',
  EINVAL: 'invalidInput',
  EACCES: 'notAuthorized',
  EPERM: 'notAuthorized',
}

/** Nothing is at such a path: it is absent, or it goes through something that is no directory. */
export const nothingBelow = (failure: Failure) =>
  failure === 'unresolved' || failure === 'notDirectory'

export const createCodes: Readonly<Record<string, FacilityReason>> = {
  EEXIST: 'conflict',
  ENOENT: 'notFound',
  ENOTDIR: 'notDirectory',
  ELOOP: 'unsupported',
  EMLINK: 'unsupported',
  EISDIR: 'unsupported',
  EINVAL: 'invalidInput',
  EILSEQ: 'invalidInput',
  EACCES: 'notAuthorized',
  EPERM: 'notAuthorized',
}

/** `EDEADLK`: the content is not on this machine yet. `ECANCELED`: nothing was asked of the system. */
export const changeCodes: Readonly<Record<string, FacilityReason>> = {
  ...createCodes,
  ENOTEMPTY: 'conflict',
  EXDEV: 'unsupported',
  EOPNOTSUPP: 'unsupported',
  ENOTSUP: 'unsupported',
  ENOTCAPABLE: 'notAuthorized',
  EDEADLK: 'unavailable',
  ECANCELED: 'unavailable',
  ENOSPC: 'capacity',
  EDQUOT: 'capacity',
  EROFS: 'notAuthorized',
  EBUSY: 'busy',
}

export const renameCodes: Readonly<Record<string, FacilityReason>> = {
  ...changeCodes,
  ENOTDIR: 'conflict',
  EISDIR: 'unsupported',
  EINVAL: 'invalidInput',
}

export function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

export function mapped<T>(table: Readonly<Record<string, T>>, error: unknown): T | undefined {
  const code = errorCode(error)
  return code !== undefined && Object.hasOwn(table, code) ? table[code] : undefined
}

export function changeFailure(
  error: unknown,
  table: Readonly<Record<string, FacilityReason>> = changeCodes,
): Failure {
  return mapped(table, error) ?? 'unknown'
}

export function tokenOf(stat: FileStats): ObjectToken {
  return { token: `${stat.dev}:${stat.ino}` }
}

export const tokenAt = async (path: string): Promise<ObjectToken> =>
  tokenOf(await lstat(path, { bigint: true }))

export function typeOf(stat: FileStats): FileInformation['type'] {
  if (stat.isSymbolicLink()) return 'symlink'
  return stat.isDirectory() ? 'directory' : 'file'
}

export function versionOf(stat: FileStats): FileVersion {
  return `${stat.mtimeMs}:${stat.size}`
}

export function reject(requestId: string, reason: FacilityReason): FacilityResult<never> {
  return { kind: 'rejected', requestId, reason }
}

export function unknown(requestId: string): FacilityResult<never> {
  return { kind: 'unknown', requestId }
}

export function failed(requestId: string, failure: Failure): FacilityResult<never> {
  if (failure === 'unresolved') return reject(requestId, 'notFound')
  if (failure === 'unknown') return unknown(requestId)
  return reject(requestId, failure)
}

export function isHostPath(path: string): boolean {
  return isAbsolute(path) && !path.includes('\0')
}

export function pathWithoutTrailingSlash(path: string): string {
  let current = path
  while (current.length > 1 && current.endsWith('/')) current = current.slice(0, -1)
  return current
}

export type DirectoryRole = 'target' | 'parent'

export type Located = Readonly<{
  parent: HeldDirectory
  name: string
  isRoot: boolean
}>

export type Ancestor = Readonly<{ ancestor: HeldDirectory; rest: readonly string[] }>

export type HostPaths = Readonly<{
  rooted: boolean
  available(): Promise<boolean>
  checkPath(path: string): Promise<Failure | undefined>
  openDirectory(path: string, role: DirectoryRole): Promise<Outcome<HeldDirectory>>
  locate(path: string): Promise<Outcome<Located>>
  nearestAncestor(path: string): Promise<Outcome<Ancestor>>
}>

export type HostPathsCore = Readonly<{
  rooted: boolean
  bind(close: CloseHandle): HostPaths
}>

/** The paths of one effect: reads resolve below the read root, writes below the write root. */
export type ScopedPaths = (effect: FileEffect) => HostPaths

export type Target = Readonly<{ path: string; effect: FileEffect }>

export type HostPathsOptions = Readonly<{
  root?: string | undefined
  expectedRoot?: string | undefined
  probeDirectory?: string | undefined
}>

export async function gate(
  paths: ScopedPaths,
  requestId: string,
  targets: readonly Target[],
): Promise<FacilityResult<never> | undefined> {
  for (const { path, effect } of targets) {
    const refusal = paths(effect).rooted ? await paths(effect).checkPath(path) : undefined
    if (refusal !== undefined) return failed(requestId, refusal)
  }
  // A rooted path's check already found its root recorded and the prerequisite satisfied.
  for (const effect of new Set(targets.map(target => target.effect)))
    if (!paths(effect).rooted && !(await paths(effect).available()))
      return reject(requestId, 'unavailable')
  return undefined
}
