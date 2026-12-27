import { createHash } from 'node:crypto'
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  ROOT_PATH,
  type ContentsAnswer,
  type ContentsAt,
  type ContentsWrite,
  type ContentsWritten,
  type ContentVersion,
  type FileLooked,
  type FileThing,
  type RelativePath,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'

export const versionOf = (bytes: Uint8Array): ContentVersion =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

const missing = (error: unknown) => {
  const { code } = error as NodeJS.ErrnoException
  if (code === 'ENOENT' || code === 'ENOTDIR') return null
  throw error
}
const HELD = '.omne-held-0-'
const held = (path: string) => join(dirname(path), `${HELD}${path.split('/').at(-1)}`)

export type Instant = Readonly<{ path: string; file: string; kind: ContentsWrite['kind'] }>
export class Stopped extends Error {}

/** The files of a machine as the environment writes them: on the condition of what is there, by exchange, and with what was left halfway found by the next who comes. */
export function createDisk(now: () => number = () => 0) {
  const kept = new Map<string, Readonly<{ path: string; bytes: Uint8Array; atMs: number }>>()
  const writes: string[] = []
  const hooks: {
    /** Before anything is looked at. An answer is given instead of a write. */
    before?: (at: Instant) => Promise<ContentsWritten | void>
    /** After what is there was compared, and before the new content takes its place. */
    between?: (at: Instant) => Promise<void>
    /** The content is in its place; what it took the place of is under another name still. */
    exchanged?: (at: Instant) => Promise<void>
    after?: (at: Instant) => Promise<void>
    look?: (path: string) => Partial<FileLooked> | undefined
  } = {}

  const present = (path: string) => readFile(path).catch(missing)
  const putAside = (path: string, bytes: Uint8Array): string => {
    const id = `kept-${kept.size + 1}`
    kept.set(id, { path, bytes, atMs: now() })
    return id
  }

  /** What a stop left under another name. It is told of only to who writes there. */
  async function tidied(path: string): Promise<string | null> {
    const left = await present(held(path))
    if (left === null) return null
    const now = await present(path)
    await rm(held(path))
    return now !== null && versionOf(now) === versionOf(left) ? null : putAside(path, left)
  }

  async function reached(at: ContentsAt): Promise<string | ContentsAnswer<never>> {
    const root = await stat(at.root, { bigint: true }).catch(missing)
    if (root === null || `${root.dev}:${root.ino}` !== at.rootIdentity) return { kind: 'replaced' }
    let path = at.root
    if (at.path === ROOT_PATH) return path
    for (const segment of at.path.split('/').slice(0, -1)) {
      path = join(path, segment)
      const found = await lstat(path).catch(missing)
      if (found?.isSymbolicLink()) return { kind: 'refused', reason: 'through-link' }
      if (found !== null && !found.isDirectory())
        return { kind: 'refused', reason: 'not-a-directory' }
    }
    return join(at.root, at.path)
  }

  async function thingAt(path: string): Promise<FileThing | null> {
    const found = await lstat(path).catch(missing)
    if (found === null) return null
    if (found.isSymbolicLink()) return { kind: 'link' }
    return found.isDirectory()
      ? { kind: 'directory', modifiedMs: found.mtimeMs }
      : { kind: 'file', bytes: found.size, modifiedMs: found.mtimeMs }
  }

  async function write(at: ContentsAt, asked: ContentsWrite): Promise<ContentsWritten> {
    const file = await reached(at)
    if (typeof file !== 'string') return file as ContentsWritten
    const instant: Instant = { path: at.path, file, kind: asked.kind }
    const instead = await hooks.before?.(instant)
    if (instead !== undefined) return instead
    if (asked.kind === 'make-directory') {
      if ((await thingAt(file)) !== null)
        return { kind: 'conflict', path: at.path, present: null, overwritten: null }
      await mkdir(file)
      return { kind: 'written', version: null, overwritten: null, leftover: null }
    }
    if (asked.kind === 'move') {
      const [one, other] = await Promise.all(
        [file, join(at.root, asked.to)].map(path => stat(path).catch(missing)),
      )
      if (one == null) return { kind: 'absent' }
      if (other != null && other.ino !== one.ino) return { kind: 'refused', reason: 'name-taken' }
      await rename(file, join(at.root, asked.to))
      return { kind: 'written', version: null, overwritten: null, leftover: null }
    }
    const thing = await thingAt(file)
    if (thing?.kind === 'link') return { kind: 'refused', reason: 'is-link' }
    const leftover = await tidied(file)
    const now = thing?.kind === 'directory' ? null : await present(file)
    const isProgram = now === null ? null : ((await stat(file)).mode & 0o100) !== 0
    const version = now === null ? null : versionOf(now)
    const conflict: ContentsWritten = {
      kind: 'conflict',
      path: at.path,
      present: version,
      overwritten: null,
    }
    const over =
      asked.kind === 'put' ? asked.over : asked.seen.kind === 'file' && asked.seen.version
    if (thing?.kind === 'directory' || (version ?? 'absent') !== over) return conflict
    const program = asked.kind === 'put' ? asked.program : undefined
    if (now !== null && program !== undefined && program.was !== isProgram) return conflict
    if (now !== null && ((await stat(file)).mode & 0o200) === 0)
      return { kind: 'refused', reason: 'no-access' }
    await hooks.between?.(instant)
    const wasMode = now === null ? 0o644 : (await stat(file).catch(() => ({ mode: 0o644 }))).mode
    const taken = await present(file)
    if (taken !== null) await rename(file, held(file))
    if (asked.kind === 'put') {
      await writeFile(file, asked.bytes)
      const mode = program === undefined ? wasMode & 0o777 : program.becomes ? 0o755 : 0o644
      await chmod(file, mode)
    }
    writes.push(at.path)
    await hooks.exchanged?.(instant)
    await rm(held(file), { force: true })
    const isTheirs = taken !== null && versionOf(taken) !== over
    const overwritten = isTheirs ? putAside(file, taken) : null
    await hooks.after?.(instant)
    return {
      kind: 'written',
      version: asked.kind === 'put' ? versionOf(asked.bytes) : null,
      overwritten,
      leftover,
    }
  }

  const unused = async () => ({ kind: 'unavailable', diagnostic: 'unused' }) as const
  const contents: WorkspaceContents = {
    write,
    async list(at, { limit }) {
      const directory = await reached(at)
      if (typeof directory !== 'string') return directory
      const names = await readdir(directory).catch(missing)
      if (names === null) return { kind: 'absent' }
      for (const name of names)
        if (name.startsWith(HELD)) await tidied(join(directory, name.slice(HELD.length)))
      const shown = names.filter(name => !name.startsWith(HELD) && name !== '.git')
      const entries = await Promise.all(
        shown.slice(0, limit).map(async name => ({
          ...(await thingAt(join(directory, name)))!,
          name,
          ignored: false,
        })),
      )
      const next = shown.length > limit ? (shown[limit - 1] ?? null) : null
      return { kind: 'read', value: { entries, skipped: [], next } }
    },
    find: unused,
    seek: unused,
    spelled: async ({ path }) => ({ kind: 'read', value: path }),
    async stat(at) {
      const file = await reached(at)
      if (typeof file !== 'string') return file
      const thing = await thingAt(file)
      return thing === null ? { kind: 'absent' } : { kind: 'read', value: thing }
    },
    async look(at) {
      const file = await reached(at)
      if (typeof file !== 'string') return file
      const thing = await thingAt(file)
      if (thing === null) return { kind: 'absent' }
      const isWritable = thing.kind === 'link' || ((await stat(file)).mode & 0o200) !== 0
      const saving = isWritable
        ? ({ kind: 'offered' } as const)
        : ({ kind: 'absent', why: 'no-access' } as const)
      const looked = { ...thing, ignored: false, saving, ...hooks.look?.(at.path) }
      return { kind: 'read', value: looked as FileLooked }
    },
    async read(at, range) {
      const file = await reached(at)
      if (typeof file !== 'string') return file
      await tidied(file)
      const bytes = await present(file)
      if (bytes === null) return { kind: 'absent' }
      const part = Uint8Array.from(bytes.subarray(range.from, range.from + range.bytes))
      const value = { version: versionOf(bytes), bytes: bytes.byteLength, from: range.from, part }
      return { kind: 'read', value }
    },
    async overwrittenSince({ root }, ms) {
      const found = [...kept].filter(
        ([, { path, atMs }]) => atMs >= ms && path.startsWith(`${root}/`),
      )
      const value = found.map(([id, { path, bytes, atMs }]) => ({
        id,
        path: path.slice(root.length + 1) as RelativePath,
        version: versionOf(bytes),
        atMs,
      }))
      return { kind: 'read', value }
    },
    async readOverwritten(at, id, range) {
      const found = kept.get(id)
      if (found === undefined) return { kind: 'absent' }
      const part = Uint8Array.from(found.bytes.subarray(range.from, range.from + range.bytes))
      return {
        kind: 'read',
        value: {
          version: versionOf(found.bytes),
          bytes: found.bytes.byteLength,
          from: range.from,
          part,
          path: found.path.slice(at.root.length + 1) as RelativePath,
          atMs: found.atMs,
        },
      }
    },
  }
  return { contents, hooks, writes, kept }
}
export type Disk = ReturnType<typeof createDisk>
