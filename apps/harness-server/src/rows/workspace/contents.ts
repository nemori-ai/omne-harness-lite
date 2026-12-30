import { constants, type BigIntStats } from 'node:fs'
import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  FileInformation,
  FileSearchPattern,
  FileSkips,
} from '@omne-harness/execution-environment-contract'
import { ignoredPaths, type IgnoreFile } from '@omne-harness/execution-environment-host-local'
import {
  pathBelow,
  pathSegments,
  relativePath,
  ROOT_PATH,
  WRITE_BOUNDS,
  type ContentsAt,
  type FileLooked,
  type FilesFound,
  type FilesPage,
  type FilesPattern,
  type FilesPosition,
  type FilesSkipped,
  type FileThing,
  type RelativePath,
  type Saving,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import { createKnownVersions } from './content-version.ts'
import { meet, refused, spelledOnDisk, type Met } from './contents-place.ts'
import { markOf, seekFile } from './contents-seeking.ts'
import {
  createHostWays,
  failureOf,
  HOST_AWAY,
  fileRefusal,
  reach,
  readFile,
  refusalWhenStillShared,
  steady,
  type Attempt,
  type HostWays,
  type SetAsideHere,
} from './contents-reach.ts'
import { readSetAside, setAsideSince, writeContents } from './contents-writing.ts'

const RULES = '.gitignore'
const RULES_MOST_BYTES = 256 * 1024
const GIT = '.git'
/** As a disk may have it that takes every case for one name. */
const GIT_NAMES = ['.', 'gG', 'iI', 'tT'].reduce<readonly string[]>(
  (made, letters) => made.flatMap(each => [...letters].map(letter => each + letter)),
  [''],
)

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

async function rulesIn(
  ways: HostWays,
  at: ContentsAt,
  directory: RelativePath,
): Promise<IgnoreFile | null> {
  const place = { ...at, path: pathBelow(directory, RULES) }
  const met = await meet(place)
  if (met.kind !== 'met' || !met.stat.isFile()) return null
  try {
    const { files, request } = await reach(ways, place, met.path)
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
  ways: HostWays,
  at: ContentsAt,
  directory: RelativePath,
): Promise<readonly IgnoreFile[]> {
  const above = pathSegments(directory).map(
    (_, index, all) => all.slice(0, index).join('/') || ROOT_PATH,
  ) as RelativePath[]
  const found = await Promise.all([...above, directory].map(each => rulesIn(ways, at, each)))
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

async function listDirectory(
  ways: HostWays,
  at: ContentsAt,
  met: Met,
  asked: Parameters<WorkspaceContents['list']>[1],
): Promise<Attempt<FilesPage>> {
  const { files, request } = await reach(ways, at, met.path)
  const [listed, rules] = await Promise.all([
    files.list({ ...request, ...asked }),
    rulesDownTo(ways, at, at.path),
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
  ways: HostWays,
  at: ContentsAt,
  met: Met,
  asked: Parameters<WorkspaceContents['find']>[1],
): Promise<Attempt<FilesFound>> {
  const after = asked.after === undefined ? undefined : positionBelow(at.path, asked.after)
  if (after === null) return refused('bad-request')
  const { without } = asked
  const everything = asked.everything ?? false
  const git = without !== undefined ? GIT_NAMES : everything ? [] : [GIT]
  const rules =
    everything || at.path === ROOT_PATH ? [] : await rulesDownTo(ways, at, parentOf(at.path))
  const { request } = await reach(ways, at, met.path)
  const files = ways.files(
    at,
    without?.map(path => join(at.root, path)),
  )
  const found = await files.search({
    ...request,
    pattern: patternOf(asked.pattern),
    ignoreCase: asked.ignoreCase ?? false,
    recursive: true,
    excludeDirectories: git,
    ignoreFiles: everything ? [] : [RULES],
    ignoreAbove: rules.map(({ directory, text }) => ({
      start: directory === '' ? at.path : at.path.slice(directory.length + 1),
      text,
    })),
    ...(after !== undefined && { after }),
    limit: asked.limit,
  })
  if (found.kind !== 'done') {
    if ('pattern' in found)
      return refused(found.pattern === 'tooLarge' ? 'pattern-too-large' : 'not-a-pattern')
    return found.kind === 'rejected' && found.reason === 'invalidInput'
      ? refused('bad-request')
      : failureOf(found)
  }
  const place = belowRoot(at, met.path)
  const { hits, skipped, end } = found.value
  const value: FilesFound = {
    hits: hits
      .filter(({ path }) => !git.some(name => path.endsWith(`/${name}`)))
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

const WHY = {
  fileSystem: 'file-system',
  nowhereToKeep: 'nowhere-to-keep',
  platform: 'platform',
} as const

const allows = (mode: number) => (path: string) =>
  access(path, mode).then(
    () => true,
    () => false,
  )
const isWritable = allows(constants.W_OK)
const isReadable = allows(constants.R_OK)

/** A change puts another file in the place of the first, so the directory has to let it too. */
async function savingAt(
  ways: HostWays,
  at: ContentsAt,
  { path, stat }: Met,
): Promise<Attempt<Saving | null>> {
  const isDirectory = stat.isDirectory()
  if (!isDirectory && !stat.isFile()) return { kind: 'read', value: null }
  if (ways.isHostAway()) return HOST_AWAY
  const { files, request } = await reach(ways, at, path)
  const looked = await files.stat({ ...request, contentChecked: true })
  if (looked.kind !== 'done') return failureOf(looked)
  const { contentChecked } = looked.value
  const absent = (why: Extract<Saving, { kind: 'absent' }>['why']) =>
    ({ kind: 'read', value: { kind: 'absent', why } }) as const
  if (contentChecked?.kind !== 'offered') return absent(WHY[contentChecked?.why ?? 'platform'])
  if (!isDirectory && stat.size > BigInt(WRITE_BOUNDS.contentBytes)) return absent('too-large')
  if (
    !isDirectory &&
    (await refusalWhenStillShared(ways, at, { kind: 'met', path, stat })) !== null
  )
    return absent('shared')
  const isAllowed = (await isWritable(path)) && (isDirectory || (await isWritable(dirname(path))))
  return isAllowed ? { kind: 'read', value: { kind: 'offered' } } : absent('no-access')
}

async function lookAt(ways: HostWays, at: ContentsAt, met: Met): Promise<Attempt<FileLooked>> {
  const [rules, saving] = await Promise.all([
    rulesDownTo(ways, at, parentOf(at.path)),
    savingAt(ways, at, met),
  ])
  if (saving.kind !== 'read') return saving
  const isIgnored = at.path !== ROOT_PATH && ignoredPaths(rules)(at.path, met.stat.isDirectory())
  const version = met.stat.isFile() ? ways.known.of(met.stat) : undefined
  const mark = markOf(met.stat)
  const spelled = mark === undefined ? undefined : await spelledOnDisk(at)
  return {
    kind: 'read',
    value: {
      ...thingAt(met.stat),
      ignored: isIgnored,
      saving: saving.value,
      ...(version !== undefined && { version }),
      ...(mark !== undefined && { mark }),
      ...(spelled?.kind === 'read' && spelled.value !== at.path && { spelled: spelled.value }),
    },
  }
}

export function createHostContents(
  options: Readonly<{ now: () => number }> & SetAsideHere,
): WorkspaceContents {
  const ways = createHostWays(createKnownVersions(options.now), options)
  return {
    list: (at, asked) =>
      steady(at, async met => directoryRefusal(met) ?? listDirectory(ways, at, met, asked)),
    look: at => steady(at, met => lookAt(ways, at, met)),
    stat: at =>
      steady(at, async ({ path, stat }) => {
        const isBarred = stat.isFile() && (stat.nlink > 1n || !(await isReadable(path)))
        return { kind: 'read', value: { ...thingAt(stat), ...(isBarred && { isBarred }) } }
      }),
    spelled: spelledOnDisk,
    seek: (at, mark) => seekFile(at, mark, options.now),
    read: (at, range, signal) =>
      steady(
        at,
        async met =>
          fileRefusal(met) ??
          (await refusalWhenStillShared(ways, at, met)) ??
          readFile(ways, at, met, range, signal),
      ),
    find: (at, asked) =>
      steady(at, async met => directoryRefusal(met) ?? searchBelow(ways, at, met, asked)),
    write: (at, asked) => writeContents(ways, at, asked),
    overwrittenSince: (at, ms) => setAsideSince(ways, at, ms),
    readOverwritten: (at, id, range) => readSetAside(ways, at, id, range),
  }
}
