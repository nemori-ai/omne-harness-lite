import type { BigIntStats } from 'node:fs'
import {
  originRef,
  type FacilityResult,
  type FileInformation,
  type FileSearchPattern,
  type FileSkips,
} from '@omne-harness/execution-environment-contract'
import {
  createHostFiles,
  hostObjectToken,
  ignoredPaths,
  type IgnoreFile,
} from '@omne-harness/execution-environment-host-local'
import type { Access } from '@omne-harness/legal-identity'
import {
  pathBelow,
  pathSegments,
  relativePath,
  ROOT_PATH,
  type ContentsAnswer,
  type ContentsAt,
  type FilePart,
  type FileRange,
  type FilesFound,
  type FilesPage,
  type FilesPattern,
  type FilesPosition,
  type FilesSkipped,
  type FileThing,
  type RelativePath,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import {
  createKnownVersions,
  stampOf,
  versionDigest,
  type KnownVersions,
} from './content-version.ts'
import { meet, refused, unavailable, unreadOf, type Met, type Unread } from './contents-place.ts'

const RULES = '.gitignore'
const RULES_MOST_BYTES = 256 * 1024
const GIT = '.git'
const SEGMENT_BYTES = 1024 * 1024
/** The version is a digest of the whole: above this it would take many seconds. */
const READ_MOST_BYTES = 2 * 1024 * 1024 * 1024
const ATTEMPTS = 3

const CHANGING = Object.freeze({ kind: 'changing' as const })
type Attempt<T> = ContentsAnswer<T> | typeof CHANGING
type Failed = Exclude<FacilityResult<never>, { kind: 'done' }>

function failureOf(result: Failed): Unread | typeof CHANGING {
  if (result.kind === 'unresolved') return CHANGING
  if (result.kind !== 'rejected') return unavailable(result.kind)
  switch (result.reason) {
    case 'notFound':
    case 'conflict':
    case 'unsupported':
      return CHANGING
    case 'notAuthorized':
      return refused('no-access')
    default:
      return unavailable(result.reason)
  }
}

async function steady<T>(
  at: ContentsAt,
  run: (met: Met) => Promise<Attempt<T>>,
): Promise<ContentsAnswer<T>> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const met = await meet(at)
    if (met.kind !== 'met') return met
    const answer = await run(met).catch(unreadOf)
    // It was there a moment ago: looked at again, it is gone for good or was only replaced.
    if (answer.kind !== 'changing' && answer.kind !== 'absent') return answer
  }
  return unavailable('changing')
}

/** The attachment was verified by the domain: the facility has no guard here that would ask who. */
const VERIFIED_BEFORE = Object.freeze({
  principal: null,
  tenant: null,
}) as unknown as Access<unknown>

/** A facility for one operation, fenced into the root by its identity, that leaves nothing to give back. */
async function reach({ root, rootIdentity }: ContentsAt, path: string) {
  return {
    files: createHostFiles({ read: root, write: root }, rootIdentity),
    request: {
      path,
      named: await hostObjectToken(path),
      access: VERIFIED_BEFORE,
      binding: { kind: 'host_machine' as const },
      origin: originRef('workspace-contents'),
      requestId: 'workspace-contents',
    },
  }
}

const thingOf = (type: FileInformation['type'], bytes: number, modifiedMs: number): FileThing => {
  switch (type) {
    case 'file':
      return { kind: 'file', bytes, modifiedMs }
    case 'directory':
      return { kind: 'directory', modifiedMs }
    case 'symlink':
      return { kind: 'link' }
  }
}

function thingAt(stat: BigIntStats): FileThing {
  const type = stat.isSymbolicLink() ? 'symlink' : stat.isDirectory() ? 'directory' : 'file'
  return thingOf(type, Number(stat.size), Number(stat.mtimeMs))
}

async function rulesIn(at: ContentsAt, directory: RelativePath): Promise<IgnoreFile | null> {
  const place = { ...at, path: pathBelow(directory, RULES) }
  const met = await meet(place)
  if (met.kind !== 'met' || !met.stat.isFile()) return null
  try {
    const { files, request } = await reach(place, met.path)
    const read = await files.read({ ...request, limitBytes: RULES_MOST_BYTES })
    return read.kind !== 'done' || !read.value.eof
      ? null
      : {
          directory: directory === ROOT_PATH ? '' : directory,
          text: new TextDecoder().decode(read.value.bytes),
        }
  } catch {
    return null
  }
}

/** The ignore files from the root down to a directory. One that cannot be read leaves nothing out. */
async function rulesDownTo(
  at: ContentsAt,
  directory: RelativePath,
): Promise<readonly IgnoreFile[]> {
  const above = pathSegments(directory).map(
    (_, index, all) => all.slice(0, index).join('/') || ROOT_PATH,
  ) as RelativePath[]
  const found = await Promise.all([...above, directory].map(each => rulesIn(at, each)))
  return found.filter(rules => rules !== null)
}

const parentOf = (path: RelativePath): RelativePath =>
  (pathSegments(path).slice(0, -1).join('/') || ROOT_PATH) as RelativePath

const belowRoot = (at: ContentsAt, directory: string) => {
  const cut = directory.replace(/[/\\]+$/u, '').length + 1
  return (path: string): RelativePath => pathBelow(at.path, path.slice(cut))
}

const skippedOf = (
  skipped: readonly FileSkips[],
  place: (path: string) => string,
): readonly FilesSkipped[] =>
  skipped.map(({ why, count, first }) => ({ why, count, first: first.map(place) }))

const patternOf = (pattern: FilesPattern): FileSearchPattern =>
  pattern.by === 'name' ? { by: 'part', part: pattern.name } : pattern

function positionBelow(start: RelativePath, after: FilesPosition): FilesPosition | null {
  if (start === ROOT_PATH) return after
  const path = after.path.startsWith(`${start}/`)
    ? relativePath(after.path.slice(start.length + 1))
    : null
  return path === null ? null : { ...after, path }
}

const directoryRefusal = ({ stat }: Met) =>
  stat.isDirectory() ? null : refused(stat.isSymbolicLink() ? 'is-link' : 'not-a-directory')

function fileRefusal({ stat }: Met) {
  if (stat.isSymbolicLink()) return refused('is-link')
  if (!stat.isFile()) return refused('not-a-file')
  return stat.size > BigInt(READ_MOST_BYTES) ? refused('too-large') : null
}

type Reached = Awaited<ReturnType<typeof reach>>

async function refusalWhenStillShared(at: ContentsAt, { path, stat }: Met) {
  if (stat.nlink <= 1n) return null
  const { files, request } = await reach(at, path)
  // The facility waits for a change that holds a second name and clears one that a change left.
  const read = await files.read({ ...request, limitBytes: 0 })
  return read.kind === 'rejected' && read.reason === 'notAuthorized' ? refused('shared') : CHANGING
}

async function readWhole({ files, request }: Reached, range: FileRange, size: number) {
  const digest = versionDigest()
  const kept: Uint8Array[] = []
  for (let offset = 0; ;) {
    const read = await files.read({ ...request, offsetBytes: offset, limitBytes: SEGMENT_BYTES })
    if (read.kind !== 'done') return failureOf(read)
    const { bytes, nextOffsetBytes, eof } = read.value
    digest.add(bytes)
    const part = bytes.subarray(
      Math.max(0, range.from - offset),
      Math.max(0, range.from + range.bytes - offset),
    )
    if (part.byteLength > 0) kept.push(part)
    if (eof) break
    if (nextOffsetBytes >= size) return CHANGING
    offset = nextOffsetBytes
  }
  return { kind: 'whole' as const, version: digest.version(), part: Buffer.concat(kept) }
}

async function readPart({ files, request }: Reached, { from, bytes }: FileRange) {
  const read = await files.read({ ...request, offsetBytes: from, limitBytes: bytes })
  return read.kind === 'done' ? read.value.bytes : failureOf(read)
}

async function readFile(
  known: KnownVersions,
  at: ContentsAt,
  met: Met,
  range: FileRange,
): Promise<Attempt<FilePart>> {
  const reached = await reach(at, met.path)
  const version = known.of(met.stat)
  const read =
    version === undefined
      ? await readWhole(reached, range, Number(met.stat.size))
      : await readPart(reached, range).then(part =>
          part instanceof Uint8Array ? { kind: 'whole' as const, version, part } : part,
        )
  if (read.kind !== 'whole') return read
  const after = await meet(at)
  if (after.kind !== 'met' || stampOf(after.stat) !== stampOf(met.stat)) return CHANGING
  known.keep(met.stat, read.version)
  const value = {
    version: read.version,
    bytes: Number(met.stat.size),
    from: range.from,
    part: Uint8Array.from(read.part),
  }
  return { kind: 'read', value }
}

async function listDirectory(
  at: ContentsAt,
  met: Met,
  asked: Parameters<WorkspaceContents['list']>[1],
): Promise<Attempt<FilesPage>> {
  const { files, request } = await reach(at, met.path)
  const [listed, rules] = await Promise.all([
    files.list({ ...request, ...asked }),
    rulesDownTo(at, at.path),
  ])
  if (listed.kind !== 'done') {
    const wrongAfter = listed.kind === 'rejected' && listed.reason === 'invalidInput'
    return wrongAfter ? refused('bad-request') : failureOf(listed)
  }
  const ignored = ignoredPaths(rules)
  const { entries, skipped, next = null } = listed.value
  const value = {
    entries: entries.flatMap(({ name = '', type, sizeBytes, modifiedMs }) =>
      name === GIT
        ? []
        : {
            name,
            ...thingOf(type, sizeBytes, modifiedMs),
            ignored: ignored(pathBelow(at.path, name), type === 'directory'),
          },
    ),
    skipped: skippedOf(skipped, belowRoot(at, met.path)),
    next,
  }
  return { kind: 'read', value }
}

async function searchBelow(
  at: ContentsAt,
  met: Met,
  asked: Parameters<WorkspaceContents['find']>[1],
): Promise<Attempt<FilesFound>> {
  const after = asked.after === undefined ? undefined : positionBelow(at.path, asked.after)
  if (after === null) return refused('bad-request')
  const everything = asked.everything ?? false
  const rules = everything || at.path === ROOT_PATH ? [] : await rulesDownTo(at, parentOf(at.path))
  const { files, request } = await reach(at, met.path)
  const found = await files.search({
    ...request,
    pattern: patternOf(asked.pattern),
    ignoreCase: asked.ignoreCase ?? false,
    recursive: true,
    excludeDirectories: everything ? [] : [GIT],
    ignoreFiles: everything ? [] : [RULES],
    ignoreAbove: rules.map(({ directory, text }) => ({
      start: directory === '' ? at.path : at.path.slice(directory.length + 1),
      text,
    })),
    ...(after !== undefined && { after }),
    limit: asked.limit,
  })
  if (found.kind !== 'done') {
    if (found.kind !== 'rejected' || found.reason !== 'invalidInput') return failureOf(found)
    return refused('pattern' in found ? 'pattern-too-large' : 'not-a-pattern')
  }
  const place = belowRoot(at, met.path)
  const { hits, skipped, end } = found.value
  const value: FilesFound = {
    hits: hits
      .filter(({ path }) => everything || !path.endsWith(`/${GIT}`))
      .map(({ path, type, line }) => ({
        path: place(path),
        kind: type === 'symlink' ? 'link' : type,
        line: line ?? null,
      })),
    skipped: skippedOf(skipped, place),
    end:
      end.kind === 'complete'
        ? end
        : { ...end, after: { ...end.after, path: pathBelow(at.path, end.after.path) } },
  }
  return { kind: 'read', value }
}

export function createHostContents(now: () => number): WorkspaceContents {
  const known = createKnownVersions(now)
  return {
    list: (at, asked) =>
      steady(at, async met => directoryRefusal(met) ?? listDirectory(at, met, asked)),
    look: at =>
      steady(at, async ({ stat }) => {
        const ignored = ignoredPaths(await rulesDownTo(at, parentOf(at.path)))
        const isIgnored = at.path !== ROOT_PATH && ignored(at.path, stat.isDirectory())
        return { kind: 'read', value: { ...thingAt(stat), ignored: isIgnored } }
      }),
    read: (at, range) =>
      steady(
        at,
        async met =>
          fileRefusal(met) ??
          (await refusalWhenStillShared(at, met)) ??
          readFile(known, at, met, range),
      ),
    find: (at, asked) =>
      steady(at, async met => directoryRefusal(met) ?? searchBelow(at, met, asked)),
  }
}
