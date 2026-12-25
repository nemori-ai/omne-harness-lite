import { lstat, realpath } from 'node:fs/promises'
import { posix } from 'node:path'
import { segmentsBelow } from '@omne-harness/execution-environment-contract'
import type { HeldDirectory, HeldSystem } from './content-swap/held-directory.ts'
import { climb, descend, type WalkStart } from './held-walk.ts'
import {
  errorCode,
  fail,
  mapped,
  nothingBelow,
  ok,
  openCodes,
  pathWithoutTrailingSlash,
  tokenOf,
  type CloseHandle,
  type HostPaths,
  type HostPathsCore,
  type HostPathsOptions,
  type Outcome,
} from './host-paths.ts'

type RootRecord = Readonly<{ path: string; token: string }>

async function recordOf(system: HeldSystem, root: string): Promise<RootRecord | undefined> {
  try {
    const path = await realpath(root)
    const opened = await system.hold(path, { followLast: true })
    try {
      return { path, token: tokenOf(await opened.stat()).token }
    } finally {
      await opened.close().catch(() => undefined)
    }
  } catch {
    return undefined
  }
}

function splitLast(path: string): Readonly<{ directory: string; name: string }> | undefined {
  const stripped = pathWithoutTrailingSlash(path)
  const name = posix.basename(stripped)
  if (name === '' || name === '.' || name === '..') return undefined
  return { directory: posix.dirname(stripped), name }
}

/** Reads until an answer stands; the next one asked reads again when it does not. */
function once<T>(read: () => Promise<T>, stands: (found: T) => boolean): () => Promise<T> {
  let reading: Promise<T> | undefined
  return async () => {
    reading ??= read()
    const found = await reading
    if (!stands(found)) reading = undefined
    return found
  }
}

function pathsAnywhere(system: HeldSystem, isReady: () => Promise<boolean>): HostPaths {
  const openDirectory: HostPaths['openDirectory'] = async (path, role) => {
    const opening = pathWithoutTrailingSlash(path)
    try {
      return ok(await system.hold(opening, { followLast: false }))
    } catch (error) {
      if (errorCode(error) !== 'ENOTDIR' || role !== 'target')
        return fail(mapped(openCodes, error) ?? 'unknown')
      return lstat(opening).then(
        () => fail('unsupported'),
        inner => fail(mapped(openCodes, inner) ?? 'unknown'),
      )
    }
  }
  return {
    rooted: false,
    available: isReady,
    checkPath: async () => 'unavailable',
    openDirectory,
    async locate(path) {
      const split = splitLast(path)
      if (split === undefined) return fail('invalidInput')
      const parent = await openDirectory(split.directory, 'parent')
      return parent.ok ? ok({ parent: parent.value, name: split.name, isRoot: false }) : parent
    },
    async nearestAncestor(path) {
      const rest: string[] = []
      for (let at = path; ;) {
        const split = splitLast(at)
        if (split === undefined) return fail('invalidInput')
        rest.unshift(split.name)
        const opened = await openDirectory(split.directory, 'parent')
        if (opened.ok) return ok({ ancestor: opened.value, rest })
        if (!nothingBelow(opened.failure) || split.directory === '/') return opened
        at = split.directory
      }
    },
  }
}

type RootedInput = Readonly<{
  system: HeldSystem
  record(): Promise<RootRecord | undefined>
  expectedRoot: string | undefined
  isReady(): Promise<boolean>
}>

function pathsBelowRoot(
  { system, record, expectedRoot, isReady }: RootedInput,
  close: CloseHandle,
): HostPaths {
  const openRoot = async (recorded: RootRecord): Promise<Outcome<WalkStart>> => {
    let held: HeldDirectory
    try {
      held = await system.hold(recorded.path, { followLast: true })
    } catch (error) {
      const code = errorCode(error)
      return fail(code === 'ENOENT' || code === 'ENOTDIR' ? 'notAuthorized' : 'unknown')
    }
    const stat = await held.stat().catch(() => undefined)
    const token = stat && tokenOf(stat).token
    if (stat && token === recorded.token && (expectedRoot ?? token) === token)
      return ok({ held, dev: stat.dev })
    await close(held)
    return fail(stat ? 'notAuthorized' : 'unknown')
  }

  const enter = async (
    path: string,
  ): Promise<Outcome<Readonly<{ start: WalkStart; below: readonly string[] }>>> => {
    const recorded = await record()
    if (recorded === undefined) return fail('unavailable')
    const below = segmentsBelow(recorded.path, path, 'linux')
    if (below === undefined) return fail('notAuthorized')
    const root = await openRoot(recorded)
    return root.ok ? ok({ start: root.value, below }) : root
  }

  return {
    rooted: true,
    available: async () => (await isReady()) && (await record()) !== undefined,
    /** Judged against the recorded root first, so a path outside the root or with `..` is refused
     *  before the prerequisite probe makes anything in the state directory. */
    async checkPath(path) {
      const recorded = process.platform === 'linux' ? await record() : undefined
      if (recorded === undefined) return 'unavailable'
      if (segmentsBelow(recorded.path, path, 'linux') === undefined) return 'notAuthorized'
      return (await isReady()) ? undefined : 'unavailable'
    },
    async openDirectory(path, role) {
      const entered = await enter(path)
      return entered.ok ? descend(entered.value.start, entered.value.below, role, close) : entered
    },
    async locate(path) {
      const entered = await enter(path)
      if (!entered.ok) return entered
      const { start, below } = entered.value
      const name = below.at(-1)
      if (name === undefined) return ok({ parent: start.held, name: '.', isRoot: true })
      const parent = await descend(start, below.slice(0, -1), 'parent', close)
      return parent.ok ? ok({ parent: parent.value, name, isRoot: false }) : parent
    },
    async nearestAncestor(path) {
      const entered = await enter(path)
      return entered.ok ? climb(entered.value.start, entered.value.below, close) : entered
    },
  }
}

/** Paths on a system that holds directories open, below a root or anywhere; what is found of the root and of the system is found once. */
export function createHeldPaths(
  system: HeldSystem,
  { root, expectedRoot, probeDirectory }: HostPathsOptions,
): HostPathsCore {
  const prerequisite = once(
    () => system.prerequisite(probeDirectory),
    found => found !== 'unknown',
  )
  const isReady = async () =>
    process.platform === 'linux' && (await prerequisite()) === 'satisfied'
  if (root === undefined) {
    const paths = Object.freeze(pathsAnywhere(system, isReady))
    return Object.freeze({ rooted: false, bind: () => paths })
  }
  const record = once(
    () => recordOf(system, root),
    found => found !== undefined,
  )
  const input = { system, record, expectedRoot, isReady }
  return Object.freeze({
    rooted: true,
    bind: (close: CloseHandle) => Object.freeze(pathsBelowRoot(input, close)),
  })
}
