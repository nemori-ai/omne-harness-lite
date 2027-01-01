import { execFileSync } from 'node:child_process'
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  originRef,
  type FacilityResult,
  type FileRequest,
  type FilesScope,
  type FileSearchRequest,
  type FileSkips,
  type FileSystemFacility,
  type TextOfFile,
} from '@omne-harness/execution-environment-contract'
import { createPagedTree, type NativeTree } from '../../src/file-search/paged-tree.ts'
import { createHostFilesEngine, hostObjectToken } from '../../src/host-files.ts'
import { hostFilesLimits, type HostFilesLimits } from '../../src/host-file-tree.ts'

const parsed = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!parsed.ok) throw new Error('tenant fixture did not parse')
export const access = { principal: 'subject-a', tenant: parsed.value }

const bases: string[] = []
afterEach(async () => {
  for (const base of bases.splice(0)) {
    execFileSync('chmod', ['-R', 'u+rwx', base])
    await rm(base, { recursive: true, force: true })
  }
})

export async function directory(): Promise<string> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'omne-file-search-')))
  bases.push(base)
  return base
}

/** Puts a tree: a text or bytes is a file, null a directory. */
export async function put(
  root: string,
  tree: Readonly<Record<string, string | Uint8Array | null>>,
) {
  for (const [path, held] of Object.entries(tree)) {
    await mkdir(held === null ? join(root, path) : dirname(join(root, path)), { recursive: true })
    if (held !== null) await writeFile(join(root, path), held)
  }
}

export { chmod, link, symlink, writeFile, mkdir, rm, join }

export const tokenAt = async (path: string) => {
  const stat = await lstat(path, { bigint: true })
  return { token: `${stat.dev}:${stat.ino}` }
}

export const request = async (
  path: string,
  requestId = 'asked',
): Promise<FileRequest<unknown>> => ({
  requestId,
  access,
  origin: originRef('call-1'),
  binding: { kind: 'host_machine' },
  path,
  named: await tokenAt(path),
})

export function done<T>(result: FacilityResult<T>): T {
  if (result.kind !== 'done') throw new Error(`expected done, got ${JSON.stringify(result)}`)
  return result.value
}

const errorCode = (error: unknown) =>
  error instanceof Error && 'code' in error ? error.code : undefined

/** Does what the macOS and Windows helpers say they do, on the file system of this machine: the page of an offset, one file, and their refusals. */
export function standIn(rooted: boolean): NativeTree {
  const refuse = (requestId: string, error: unknown): FacilityResult<never> => {
    const code = errorCode(error)
    if (code === 'ENOENT') return { kind: 'rejected', requestId, reason: 'notFound' }
    if (code === 'ENOTDIR' && error instanceof Error && 'syscall' in error)
      return {
        kind: 'rejected',
        requestId,
        reason: error.syscall === 'lstat' ? 'notDirectory' : 'unsupported',
      }
    if (code === 'EACCES') return { kind: 'rejected', requestId, reason: 'notAuthorized' }
    if (code === 'ELOOP') return { kind: 'rejected', requestId, reason: 'unsupported' }
    return { kind: 'unknown', requestId }
  }
  const metadata = async (path: string, name: string) => {
    const stat = await lstat(path, { bigint: true })
    const type = stat.isSymbolicLink() ? 'symlink' : stat.isDirectory() ? 'directory' : 'file'
    const [size, modified] = [Number(stat.size), Number(stat.mtimeMs)]
    const [token, version] = [`${stat.dev}:${stat.ino}`, `${modified}:${size}`]
    return { token, version, size, modified, type, name } as const
  }
  return {
    async page({ requestId, path, named }, { offset, limit }) {
      try {
        const info = await metadata(path, '')
        if (info.token !== named?.token) return { kind: 'rejected', requestId, reason: 'conflict' }
        const names = (await readdir(path, { encoding: 'buffer' }))
          .filter(name => Buffer.from(name.toString()).equals(name))
          .sort(Buffer.compare)
        const entries = []
        for (const name of names.slice(offset, offset + limit))
          entries.push(await metadata(join(path, name.toString()), name.toString()))
        return { kind: 'page', info, entries, more: offset + limit < names.length, visits: {} }
      } catch (error) {
        return refuse(requestId, error)
      }
    },
    async content({ requestId, path }, limitBytes) {
      try {
        if ((await lstat(path)).isSymbolicLink())
          throw Object.assign(new Error(), { code: 'ELOOP' })
        const file = await open(path)
        try {
          const { nlink, size } = await file.stat()
          if (rooted && nlink > 1) return { kind: 'rejected', requestId, reason: 'notAuthorized' }
          const bytes = (await file.readFile()).subarray(0, limitBytes)
          return { kind: 'content', bytes, eof: bytes.length === size }
        } finally {
          await file.close()
        }
      } catch (error) {
        return refuse(requestId, error)
      }
    },
  }
}

export type Tree = Pick<FileSystemFacility<unknown>, 'list' | 'search'>
type Options = Readonly<{
  scope?: FilesScope
  limits?: Partial<HostFilesLimits>
  now?: () => number
  textOf?: TextOfFile<unknown>
  native?: NativeTree
  objectOf?: typeof hostObjectToken
}>

export function pagedTree(options: Options = {}): Tree {
  const { scope = {}, native = standIn(scope.read !== undefined) } = options
  let generation = 0
  return createPagedTree(native, {
    scope,
    pathStyle: 'posix',
    objectOf: options.objectOf ?? hostObjectToken,
    limits: hostFilesLimits(options.limits),
    ...(options.now && { now: options.now }),
    textOf: () => options.textOf,
    issue: object => ({ object, generation: String(++generation) }),
  })
}

/** The two ways a directory is listed and searched: by descriptors on Linux, and over a native helper elsewhere. */
export const TREES: Readonly<Record<string, (options?: Options) => Tree>> = {
  'by descriptors': (options = {}) =>
    createHostFilesEngine(
      { scope: options.scope ?? {}, textOf: () => options.textOf },
      options.limits,
    ).facilityFor('trees'),
  'over a native helper': pagedTree,
}

type Asked = Omit<FileSearchRequest<unknown>, keyof FileRequest<unknown>>

export async function searched(
  tree: Tree,
  path: string,
  asked: Partial<Asked> & Pick<Asked, 'pattern'>,
) {
  return done(await tree.search({ ...(await request(path)), recursive: true, ...asked }))
}

/** What was skipped, by reason, as paths below the start. */
export function reasons(skipped: readonly FileSkips[], start: string) {
  return Object.fromEntries(
    skipped.map(({ why, first }) => [why, first.map(path => path.slice(start.length + 1)).sort()]),
  )
}
