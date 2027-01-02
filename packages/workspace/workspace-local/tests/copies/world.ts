import { execFile } from 'node:child_process'
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { Access } from '@omne-harness/legal-identity'
import {
  createCopies,
  createFileChanges,
  createFileNews,
  createGovernance,
  createInstances,
  createLandings,
  createManagementTypes,
  withCopyNews,
  type CopiesDependencies,
  type LandingDeps,
} from '@omne-harness/workspace'
import { fakeAccess, fakeAuthority, fakeMinting } from '@omne-harness/workspace/testing'
import {
  lineOfWork,
  operationId,
  type CheckEnd,
  type CheckWanted,
  type CopyTerms,
  type InstanceAt,
  type InstanceId,
  type LineOfWork,
  type OperationId,
  type RootOfWork,
} from '@omne-harness/workspace-contract'
import { createGitCheckpoints } from '@omne-harness/workspace-copies-git'
import { DirectoryType, localCopyDirectories } from '@omne-harness/workspace-filesystem'
import { GitType } from '@omne-harness/workspace-git'
import { createInProcessStore } from '../storage/in-process.ts'
import { createDisk } from './disk.ts'

const run = promisify(execFile)
export async function git(at: string, ...args: readonly string[]): Promise<string> {
  const settings = ['-c', 'user.name=w', '-c', 'user.email=w@x', '-c', 'core.hooksPath=/dev/null']
  const env = { PATH: process.env['PATH'], HOME: at, GIT_CONFIG_NOSYSTEM: '1' }
  return (await run('git', [...settings, ...args], { cwd: at, env })).stdout.trimEnd()
}

export type Files = Readonly<Record<string, string | null>>
export async function put(root: string, files: Files) {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      await rm(join(root, path))
      continue
    }
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
}

/** What every file below holds, but for the repository of the person. */
export async function filesOf(root: string): Promise<Readonly<Record<string, string>>> {
  const found: Record<string, string> = {}
  const walk = async (at: string): Promise<void> => {
    for (const name of await readdir(join(root, at))) {
      const path = at === '' ? name : `${at}/${name}`
      if (path === '.git') continue
      const stat = await lstat(join(root, path))
      if (stat.isDirectory()) await walk(path)
      else if (stat.isSymbolicLink()) found[path] = `-> ${await readlink(join(root, path))}`
      else found[path] = await readFile(join(root, path), 'utf8')
    }
  }
  await walk('')
  return found
}

export const TERMS: CopyTerms = {
  holdAfter: 2,
  giveUpAfter: 5,
  holdMs: 1_000,
  checkMs: 1_000,
  awayMs: 5_000,
  keepLandingMs: 100_000,
  keepDiscardedMs: 50_000,
  most: 12,
}
export const ALICE = fakeAccess(1)
export const BOB = fakeAccess(2)
export const op = (name: string) => operationId(name) as OperationId
export const line = (name: string) => lineOfWork(name) as LineOfWork

const CART = '1\n2\n3\n4\n5\n6\n7\n8\n9\n'

/** Copies over real repositories, real files and the scripts of the store as it runs them. */
type Over = Partial<CopiesDependencies<string>> &
  Partial<Pick<LandingDeps, 'permits'>> &
  Readonly<{ session?: SessionOfLine }>

/** Runs what a landing wants checked, as the session of the line does; null: it still runs. */
export type SessionOfLine = (
  wanted: CheckWanted,
) => Promise<Readonly<{ end: CheckEnd; isPrepared?: true }> | null>

const nobody: SessionOfLine = async () => ({
  end: { kind: 'unchecked', reason: 'nobody runs checks here' },
})

export async function world({ permits, session = nobody, ...over }: Over = {}) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'workspace-copies-')))
  const clock = { now: 1_000 }
  const { store, news } = withCopyNews(createInProcessStore())
  const types = createManagementTypes()
  types.contribute(new DirectoryType())
  types.contribute(new GitType())
  const authority = fakeAuthority()
  const minting = fakeMinting()
  const disk = createDisk(() => clock.now)
  const terms = new Map<object | 'all', CopyTerms | null>([['all', TERMS]])
  const inUse = new Set<string>()
  const busy = new Map<string, 'some' | 'unavailable'>()
  const found: string[] = []
  const wanted: InstanceId[] = []
  const directory = join(base, 'copies')
  await mkdir(directory)
  const checkpoints = createGitCheckpoints({
    person: null,
    scratchDirectory: join(base, 'merging'),
    repositoriesDirectory: join(base, 'kept'),
    copiesDirectory: directory,
    namesLeftOut: ['.omne-held-*'],
  })
  /** Directories that nothing can record now. */
  const unreadable = new Set<string>()
  const copies: typeof checkpoints = {
    ...checkpoints,
    checkpointsOf(workspace) {
      const all = checkpoints.checkpointsOf(workspace)
      return {
        ...all,
        record: async (asked, signal) =>
          unreadable.has(asked.directory)
            ? { kind: 'unavailable', reason: 'busy' }
            : all.record(asked, signal),
      }
    },
  }
  const deps: CopiesDependencies<string> = {
    authority,
    store,
    types,
    minting,
    news,
    node: 'node-1',
    copies,
    contents: disk.contents,
    changes: {
      record: (...told) => changes.record(...told),
      missed: (...told) => changes.missed(...told),
    },
    directories: localCopyDirectories,
    processes: { anyBelow: async at => busy.get(at) ?? 'none' },
    uses: { isInUse: async ({ line: of }) => inUse.has(of) },
    terms: async () => terms.get('all') ?? null,
    copiesDirectory: directory,
    now: () => clock.now,
    diagnose: each => void found.push(each),
    landingAsked: source => void wanted.push(source),
    ...over,
  }
  const governance = createGovernance(deps)
  let operations = 0
  const register = async (at: string, by: Access<string> = ALICE): Promise<InstanceAt> => {
    const asked = { operation: op(`register-${(operations += 1)}`), address: at }
    const answer = await governance.register(by, asked)
    if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
    return answer.value
  }

  const fileNews = createFileNews((instance, after) =>
    store.changes({ instance, after: after ?? 0, limit: 30, atMs: clock.now }),
  )
  const changes = createFileChanges<string>({
    instances: createInstances(deps),
    store,
    news: fileNews,
    contents: disk.contents,
    now: () => clock.now,
    keepMs: async () => 1_000_000,
    after: () => () => undefined,
    diagnose: each => void found.push(each),
  })
  /** As a process that takes the landings up: it knows nothing but what is on record. */
  const landings = (instead: Partial<LandingDeps> = {}) =>
    createLandings({
      ...deps,
      permits: permits ?? { mayWrite: async () => ({ kind: 'allowed' }) },
      ...instead,
    })

  const service = createCopies(deps)
  const rootOf = (at: InstanceAt, isReadOnly = false): RootOfWork => ({ ...at, isReadOnly })
  const build = (
    of: string,
    roots: readonly RootOfWork[],
    asked: Readonly<{ operation?: string; name?: string; by?: Access<string>; held?: string }> = {},
  ) =>
    service.build(asked.by ?? ALICE, {
      operation: op(asked.operation ?? `build-${of}`),
      line: line(of),
      name: asked.name ?? of,
      roots,
      ...(asked.held !== undefined && { held: asked.held }),
    })
  /** A copy of that place for that line, as it was built. */
  const copyOf = async (of: string, at: InstanceAt, held?: string) => {
    const built = await build(of, [rootOf(at)], held === undefined ? {} : { held })
    if (built.kind !== 'built') throw new Error(JSON.stringify(built))
    const [root] = built.roots
    return { copy: root!.copy!, directory: root!.directory }
  }

  return {
    base,
    clock,
    store,
    authority,
    governance,
    disk,
    copies,
    terms,
    inUse,
    busy,
    unreadable,
    found,
    wanted,
    deps,
    service,
    changes,
    session,
    landings,
    register,
    rootOf,
    build,
    copyOf,
    recordOf: async (copy: InstanceId) => {
      const read = await store.copy(copy)
      if (read.kind !== 'read' || read.value === null) throw new Error('no copy')
      return read.value
    },
    /** A repository with a commit, a change that is not in it, and files that are ignored. */
    async shop(name = 'shop'): Promise<Readonly<{ root: string; at: InstanceAt }>> {
      const root = join(base, name)
      await mkdir(root)
      await git(root, 'init', '--quiet', '-b', 'main')
      await put(root, {
        '.gitignore': 'node_modules\n.env\n.omne.local\n',
        'src/cart.ts': CART,
        'src/price.ts': 'price\n',
        'run.sh': '#!/bin/sh\n',
      })
      await chmod(join(root, 'run.sh'), 0o755)
      await git(root, 'add', '-A')
      await git(root, 'commit', '--quiet', '-m', 'start')
      await put(root, {
        'src/price.ts': 'price, not committed\n',
        'notes.md': 'nobody told git of it\n',
        'node_modules/zod/index.js': 'ignored\n',
        '.env': 'KEY=1\n',
      })
      return { root, at: await register(root) }
    },
    async plain(name = 'notes', files: Files = { 'a.md': 'a\n', 'b/c.md': 'c\n' }) {
      const root = join(base, name)
      await mkdir(root, { recursive: true })
      await put(root, files)
      return { root, at: await register(root) }
    },
    /** Whatever no line holds is gone at once, as it would be in an hour. */
    async collect(): Promise<void> {
      const kept = join(base, 'kept')
      for (const name of await readdir(kept)) {
        if (name === 'home') continue
        await git(join(kept, name, 'store.git'), 'gc', '--quiet', '--prune=now', '--no-cruft')
      }
    },
    clear: () => rm(base, { recursive: true, force: true }),
  }
}
export type World = Awaited<ReturnType<typeof world>>
export { CART }
