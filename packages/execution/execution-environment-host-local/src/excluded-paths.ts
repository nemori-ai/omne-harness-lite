import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import {
  excludedBelow,
  excludedRoots,
  fileEffects,
  scopeStanding,
  takesWhole,
  type ExcludedRoot,
  type FacilityResult,
  type FileEffect,
  type FilesScope,
  type FileSystemFacility,
  type FileTarget,
  type ObjectToken,
  type PathStyle,
  type ScopedFileOperation,
} from '@omne-harness/execution-environment-contract'
import { childPath } from './file-search/names.ts'
import { errorCode, isHostPath, reject } from './host-paths.ts'

const missing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(errorCode(error) ?? '')

/** Where a host path really is, with what is not there yet kept as named; `follow` also follows a link the path itself is. Undefined: it cannot be told. */
export async function canonicalHostPath(
  path: string,
  follow: boolean,
): Promise<string | undefined> {
  const rest: string[] = []
  let current = path
  if (!follow)
    try {
      if ((await lstat(current)).isSymbolicLink()) {
        rest.unshift(basename(current))
        current = dirname(current)
      }
    } catch (error) {
      if (!missing(error)) return undefined
    }
  for (;;)
    try {
      return join(await realpath(current), ...rest)
    } catch (error) {
      const up = dirname(current)
      if (!missing(error) || up === current) return undefined
      rest.unshift(basename(current))
      current = up
    }
}

async function canonicalScope(
  scope: FilesScope,
  effect: FileEffect,
): Promise<FilesScope | undefined> {
  const moved = async (root: string) => (await canonicalHostPath(root, true)) ?? null
  const really = async (named: readonly string[]) =>
    (await Promise.all(named.map(moved))).filter(root => root !== null)
  const side = scope[effect]
  const roots = side === undefined ? undefined : await really([side].flat())
  const except: ExcludedRoot[] = []
  for (const each of excludedRoots(scope, effect)) {
    const root = await moved(each.root)
    if (root === null) return undefined
    if (each.below === 'all' || each.but === undefined) except.push({ ...each, root })
    else except.push({ ...each, root, but: await really(each.but) })
  }
  return {
    ...(roots === undefined ? {} : { [effect]: roots }),
    except: { [effect]: except },
  }
}

export type HostPathUse = Readonly<{ style: PathStyle; follow?: boolean; whole?: boolean }>

/** Whether the roots a scope leaves out hold a host path, or for a `whole` use lie below it: by the path as named, and by where it really is, so a link, a short name or another case does not lead into one. */
export async function excludedOnHost(
  scope: FilesScope,
  effect: FileEffect,
  path: string,
  use: HostPathUse,
): Promise<'excluded' | 'free' | 'unknown'> {
  if (excludedRoots(scope, effect).length === 0) return 'free'
  const holds = (at: FilesScope, own: string) =>
    scopeStanding(at, effect, own, use.style).kind === 'excluded' ||
    (use.whole === true && excludedBelow(at, effect, own, use.style) !== undefined)
  if (holds(scope, path)) return 'excluded'
  const [real, own] = await Promise.all([
    canonicalHostPath(path, use.follow === true),
    canonicalScope(scope, effect),
  ])
  if (real === undefined || own === undefined) return 'unknown'
  if (holds(own, real)) return 'excluded'
  return scope[effect] === undefined &&
    scopeStanding(own, effect, real, use.style).kind === 'outside'
    ? 'unknown'
    : 'free'
}

export type ObjectOf = (path: string) => Promise<ObjectToken>
export type ExcludedBounds = Readonly<{
  scope: FilesScope
  pathStyle: PathStyle
  objectOf: ObjectOf
}>

/** Whether an object is one of the roots a scope leaves out, whatever name or link led to it. All are when one of those roots cannot be told; a root that is not there is none. */
export async function excludedObjects(
  scope: FilesScope,
  effect: FileEffect,
  objectOf: ObjectOf,
): Promise<(object: ObjectToken) => boolean> {
  const tokens: string[] = []
  for (const { root } of excludedRoots(scope, effect))
    try {
      tokens.push((await objectOf(await realpath(root))).token)
    } catch (error) {
      if (!missing(error)) return () => true
    }
  return ({ token }) => tokens.includes(token)
}

const touchesBytes = (operation: ScopedFileOperation): boolean =>
  operation === 'read' ||
  operation === 'write' ||
  operation === 'commitBatch' ||
  operation === 'copy'

/** A file with a second name may be one of an excluded root, and its bytes are the same under both. */
export async function sharesBytes(path: string): Promise<boolean> {
  const found = await lstat(path).catch(() => undefined)
  return found?.isFile() === true && found.nlink > 1
}

type Entry = Readonly<{ path: string; named: unknown; bytes: Uint8Array }>
type Asked = Readonly<{
  requestId: string
  path?: string
  named?: unknown
  binding: object
  target?: FileTarget
  bytes?: Uint8Array
  entries?: readonly Entry[]
  recursive?: boolean
}>

const copied = <T>(value: T): T =>
  value instanceof Uint8Array
    ? (Uint8Array.from(value) as T)
    : Array.isArray(value)
      ? (value.map(copied) as T)
      : typeof value === 'object' && value !== null
        ? { ...value }
        : value

/** The request as it stood when it was made: what the caller changes while it is judged does not reach the operation. */
function owned<Q extends Asked>(request: Q): Q {
  const own: Record<string, unknown> = { ...request }
  for (const [field, value] of Object.entries(request)) own[field] = copied(value)
  if (request.target !== undefined)
    own['target'] = { ...request.target, named: copied(request.target.named) }
  if (request.entries !== undefined)
    own['entries'] = request.entries.map(entry => ({
      ...entry,
      named: copied(entry.named),
      bytes: copied(entry.bytes),
    }))
  return own as Q
}

type Use = Readonly<{ path: string; effect: FileEffect; whole: boolean; content: boolean }>

function usesOf(operation: ScopedFileOperation, request: Asked): readonly Use[] {
  const effects: Readonly<{ path: FileEffect; target?: FileEffect }> = fileEffects[operation]
  const whole = takesWhole(operation, request.recursive === true)
  const content = touchesBytes(operation)
  const paths = request.path === undefined ? [] : [request.path]
  const own = [...paths, ...(request.entries ?? []).map(entry => entry.path)].map(path => ({
    path,
    effect: effects.path,
    whole,
    content,
  }))
  if (effects.target === undefined || request.target === undefined) return own
  const { path } = request.target
  return [...own, { path, effect: effects.target, whole: false, content: false }]
}

async function refusal(
  { scope, pathStyle: style }: Pick<ExcludedBounds, 'scope' | 'pathStyle'>,
  operation: ScopedFileOperation,
  request: Asked,
): Promise<FacilityResult<never> | undefined> {
  for (const { path, effect, whole, content } of usesOf(operation, request)) {
    if (excludedRoots(scope, effect).length === 0 || !isHostPath(path)) continue
    const found = await excludedOnHost(scope, effect, path, { style, whole })
    if (found === 'unknown') return reject(request.requestId, 'unsupported')
    if (found === 'excluded' || (content && (await sharesBytes(path))))
      return reject(request.requestId, 'notAuthorized')
  }
  return undefined
}

type List = FileSystemFacility<unknown>['list']
const SKIPS_SHOWN = 20

async function listedWithout(
  answer: Awaited<ReturnType<List>>,
  isExcluded: (object: ObjectToken) => boolean,
  path: string,
): ReturnType<List> {
  if (answer.kind !== 'done') return answer
  const { value } = answer
  const out = value.entries.filter(entry => isExcluded(entry.object))
  if (out.length === 0) return answer
  const why = 'outsideScope'
  const told = value.skipped.find(each => each.why === why)
  const paths = out.map(({ name }) => (name === undefined ? path : childPath(path, name)))
  const goneRound = {
    why,
    count: out.length + (told?.count ?? 0),
    first: [...(told?.first ?? []), ...paths].slice(0, SKIPS_SHOWN),
  } as const
  const entries = value.entries.filter(entry => !out.includes(entry))
  const skipped = [...value.skipped.filter(each => each !== told), goneRound]
  return { ...answer, value: { ...value, entries, skipped } }
}

/** The files of an engine with the excluded roots of its scope judged before any operation, on every platform alike. */
export function withoutExcludedRoots(
  files: FileSystemFacility<unknown>,
  bounds: ExcludedBounds,
): FileSystemFacility<unknown> {
  const { scope, objectOf } = bounds
  if (excludedRoots(scope, 'read').length + excludedRoots(scope, 'write').length === 0) return files
  const judged =
    <Q extends Asked, R>(operation: ScopedFileOperation, run: (request: Q) => Promise<R>) =>
    async (request: Q): Promise<R | FacilityResult<never>> => {
      const own = owned(request)
      return (await refusal(bounds, operation, own)) ?? run(own)
    }
  const list: List = async request => {
    const answer = await files.list(request)
    return listedWithout(answer, await excludedObjects(scope, 'read', objectOf), request.path)
  }
  return {
    ...files,
    read: judged('read', files.read),
    stat: judged('stat', files.stat),
    write: judged('write', files.write),
    list: judged('list', list),
    search: judged('search', files.search),
    mkdir: judged('mkdir', files.mkdir),
    remove: judged('remove', files.remove),
    move: judged('move', files.move),
    copy: judged('copy', files.copy),
    commitBatch: judged('commitBatch', files.commitBatch),
  }
}
