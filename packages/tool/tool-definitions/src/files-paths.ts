import { posix, win32 } from 'node:path'
import type { PathStyle } from '@omne-harness/execution-environment-contract'
import type { FilesAuthorEnvironment } from './environment.ts'

type Files = FilesAuthorEnvironment['files']
type PathFlavor = typeof posix

export type WorkingDirectory = Readonly<{ path: string; flavor: PathFlavor }>

const windowsRoot = /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/u
const driveRelative = /^[A-Za-z]:(?![\\/])/u

export function workingDirectoryOf(text: string): WorkingDirectory | undefined {
  if (windowsRoot.test(text)) return { path: text, flavor: win32 }
  if (text.startsWith('/')) return { path: text, flavor: posix }
  return undefined
}

/** How a path is written, by its own text: a tool is told of paths, not of the system they are on. */
export const styleOf = (path: string): PathStyle => (windowsRoot.test(path) ? 'windows' : 'posix')

function isRelative(path: string, flavor: PathFlavor): boolean {
  return !flavor.isAbsolute(path) && !(flavor === win32 && driveRelative.test(path))
}

function keepTrailingSeparator(given: string, resolved: string, flavor: PathFlavor): string {
  const separators = flavor === win32 ? /[\\/]$/u : /\/$/u
  return separators.test(given) && !separators.test(resolved) ? resolved + flavor.sep : resolved
}

export function placePath(path: string, directory: WorkingDirectory | undefined): string {
  if (directory === undefined || !isRelative(path, directory.flavor)) return path
  return keepTrailingSeparator(
    path,
    directory.flavor.resolve(directory.path, path),
    directory.flavor,
  )
}

export function looksRelative(path: string): boolean {
  return isRelative(path, posix) && isRelative(path, win32)
}

/** Said where a relative path or a start needs a directory and the call has none. */
export const noPlace = (why: string | undefined): string =>
  `this call has no working directory${why === undefined ? '' : ` (${why})`}`

/** A path as a receipt says it: as it was given, and where that is when it was relative. */
export function pathSaid(
  name: 'path' | 'target',
  path: string,
  directory: WorkingDirectory | undefined,
): string {
  const resolved = placePath(path, directory)
  return `${name}=${JSON.stringify(path)}${resolved === path ? '' : ` resolved_${name}=${JSON.stringify(resolved)}`}`
}

/** The files of a call, with every relative path placed in its working directory. */
export function placedFiles(files: Files, directory: WorkingDirectory | undefined): Files {
  const at = <Q extends Readonly<{ path: string }>>(request: Q): Q => ({
    ...request,
    path: placePath(request.path, directory),
  })
  const both = <Q extends Readonly<{ path: string; target: Readonly<{ path: string }> }>>(
    request: Q,
  ): Q => ({ ...at(request), target: at(request.target) })
  return {
    read: request => files.read(at(request)),
    stat: request => files.stat(at(request)),
    write: request => files.write(at(request)),
    close: request => files.close(request),
    list: request => files.list(at(request)),
    search: request => files.search(at(request)),
    mkdir: request => files.mkdir(at(request)),
    remove: request => files.remove(at(request)),
    move: request => files.move(both(request)),
    copy: request => files.copy(both(request)),
    commitBatch: request =>
      files.commitBatch({ ...request, entries: request.entries.map(entry => at(entry)) }),
    recoverBatch: request => files.recoverBatch(request),
  }
}
