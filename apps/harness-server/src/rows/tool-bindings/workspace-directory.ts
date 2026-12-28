import { randomBytes } from 'node:crypto'
import { mkdir, open, readdir, realpath, rename, rm, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { PackageReadFailure, digestBytes, streamOf, type PackageReader } from '@omne-harness/assets'
import { fileParts } from '@omne-harness/assets-local'
import type { Placed } from '@omne-harness/assets-tools'
import {
  scopeRoots,
  withinScope,
  type FileEffect,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import { excludedOnHost, hostPathStyle } from '@omne-harness/execution-environment-host-local'
import { nodeFileIo } from '../plugin-access/file-io.ts'

const hidden = (name: string): boolean => name.startsWith('.') && name !== '.omne'
const safe = (path: string): boolean =>
  path !== '' &&
  !path.startsWith('/') &&
  !path.includes('\\') &&
  path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..')

/** A directory on disk as a package: its files, none under a name that begins with a dot other than `.omne`, where a package declares what it needs; each opened only as it was listed. */
function directoryPackage(root: string): PackageReader {
  return {
    async manifest() {
      try {
        const found = await readdir(root, { recursive: true, withFileTypes: true })
        const files = found
          .filter(entry => entry.isFile())
          .map(entry =>
            join(entry.parentPath, entry.name)
              .slice(root.length + 1)
              .split(sep),
          )
          .filter(segments => !segments.some(hidden))
        const entries = await Promise.all(
          files.map(async segments => {
            const file = join(root, ...segments)
            const [{ size }, { digest }] = await Promise.all([
              stat(file),
              nodeFileIo.digest(file, false),
            ])
            return { path: segments.join('/'), bytes: size, digest: `sha256:${digest}` }
          }),
        )
        return { ok: { entries: entries.sort((left, right) => (left.path < right.path ? -1 : 1)) } }
      } catch {
        return { failure: 'unavailable' }
      }
    },
    async open(path, expected) {
      if (!safe(path)) return { failure: 'entry-not-found' }
      try {
        const file = join(root, ...path.split('/'))
        const { size } = await stat(file)
        const bytes = await nodeFileIo.range(file, 0, size)
        return digestBytes(bytes) === expected ? { ok: bytes } : { failure: 'material-unavailable' }
      } catch {
        return { failure: 'entry-not-found' }
      }
    },
    async *stream(path, expected, range) {
      if (!safe(path)) throw new PackageReadFailure('entry-not-found')
      const file = join(root, ...path.split('/'))
      const size = await stat(file).then(
        found => found.size,
        () => undefined,
      )
      if (size === undefined) throw new PackageReadFailure('entry-not-found')
      yield* fileParts(file, { bytes: size, digest: expected }, range)
    },
  }
}

export type Working = Readonly<{ path: string; files: FilesScope }>

const named = (path: string): boolean => path !== '' && !path.includes('\0')

export async function allowed(
  scope: FilesScope,
  effect: FileEffect,
  real: string,
  taking: 'with all below it' | 'itself' = 'with all below it',
): Promise<boolean> {
  if (
    (await excludedOnHost(scope, effect, real, {
      style: hostPathStyle(),
      follow: true,
      whole: taking === 'with all below it',
    })) !== 'free'
  )
    return false
  const roots = scopeRoots(scope, effect)
  if (roots === undefined) return true
  const resolved = await Promise.all(roots.map(root => realpath(root).catch(() => undefined)))
  const inside = resolved.filter(root => root !== undefined)
  return withinScope({ [effect]: inside }, effect, real, hostPathStyle())
}

export async function directoryIn(
  working: Working,
  path: string,
): Promise<PackageReader | 'absent' | 'outside' | 'unavailable'> {
  if (!named(path)) return 'absent'
  try {
    const root = await realpath(resolve(await realpath(working.path), path)).catch(() => undefined)
    if (root === undefined) return 'absent'
    if (!(await allowed(working.files, 'read', root))) return 'outside'
    return (await stat(root)).isDirectory() ? directoryPackage(root) : 'absent'
  } catch {
    return 'unavailable'
  }
}

/** The deepest part of a path that is there, and what it really is: a link on the way is followed before anything is made under it. */
async function deepest(path: string): Promise<Readonly<{ at: string; real: string }>> {
  for (let at = path; ; at = dirname(at)) {
    const real = await realpath(at).catch(() => undefined)
    if (real !== undefined) return { at, real }
  }
}

async function landingOf(path: string): Promise<string> {
  const { at, real } = await deepest(path)
  return join(real, relative(at, path))
}

type Listed = readonly Readonly<{ path: string; bytes: number; digest: string }>[]

function differing(wanted: Listed, there: Listed): readonly string[] {
  const now = new Map(there.map(entry => [entry.path, entry.digest]))
  const asked = new Set(wanted.map(entry => entry.path))
  const changed = wanted.filter(entry => now.get(entry.path) !== entry.digest)
  const extra = there.filter(entry => !asked.has(entry.path))
  return [...changed, ...extra].map(entry => entry.path).sort()
}

/** Every file is written beside the target first, so a file that cannot be read leaves nothing behind. */
async function writeAll(target: string, exists: boolean, from: PackageReader, files: Listed) {
  const staged = `${target}.export-${randomBytes(4).toString('hex')}`
  try {
    for (const { path, digest } of files) {
      const file = join(staged, ...path.split('/'))
      await mkdir(dirname(file), { recursive: true })
      const handle = await open(file, 'wx')
      try {
        for await (const part of streamOf(from, path, digest)) await handle.write(part)
      } finally {
        await handle.close()
      }
    }
    if (!exists) return await rename(staged, target)
    for (const name of await readdir(staged)) await rename(join(staged, name), join(target, name))
  } finally {
    await rm(staged, { recursive: true, force: true })
  }
}

/** Whether the files scope of the call lets that be written, whether it is there yet or not. */
export async function mayWriteIn(working: Working, path: string): Promise<boolean> {
  return allowed(working.files, 'write', await landingOf(resolve(working.path, path)))
}

/** Writes a package into a directory that is missing or holds no file; else tells whether what is there is the same. Outside: the files scope of the call does not let it be written. */
export async function placeIn(
  working: Working,
  path: string,
  from: PackageReader,
): Promise<Placed> {
  if (!named(path)) return { kind: 'absent' }
  const target = await landingOf(resolve(await realpath(working.path), path))
  if (!(await allowed(working.files, 'write', target))) return { kind: 'outside' }
  const found = await stat(target).catch(() => undefined)
  if (found !== undefined && !found.isDirectory()) return { kind: 'absent' }
  const parent = await stat((await deepest(dirname(target))).real)
  if (!parent.isDirectory()) return { kind: 'absent' }
  const wanted = await from.manifest()
  if (!('ok' in wanted) || !wanted.ok.entries.every(entry => safe(entry.path)))
    return { kind: 'unavailable' }
  const files = wanted.ok.entries
  const there = found === undefined ? undefined : await directoryPackage(target).manifest()
  if (there !== undefined && !('ok' in there)) return { kind: 'unavailable' }
  if (there !== undefined && there.ok.entries.length > 0) {
    const paths = differing(files, there.ok.entries)
    if (paths.length === 0) return { kind: 'same' }
    return { kind: 'differs', paths: paths.slice(0, 10), more: Math.max(0, paths.length - 10) }
  }
  // The first parent made here is taken away again when nothing could be written under it.
  const made = await mkdir(dirname(target), { recursive: true })
  try {
    await writeAll(target, found !== undefined, from, files)
  } catch (error) {
    if (made !== undefined) await rm(made, { recursive: true, force: true })
    throw error
  }
  return { kind: 'written', files: files.length, bytes: files.reduce((sum, f) => sum + f.bytes, 0) }
}
