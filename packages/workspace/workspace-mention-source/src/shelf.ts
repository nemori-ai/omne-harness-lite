import type { FoundGiven, MentionFinding } from '@omne-harness/session-cordis-contract/cordis'
import type { MentionRoot } from '@omne-harness/session-cordis-contract/cordis'
import type { MentionThing } from '@omne-harness/session-contract'
import { ABORTED, unlessAborted } from '@omne-harness/time-source'
import { workspaceCodec } from '@omne-harness/legal-identity'
import {
  relativePath,
  type FileAt,
  type FileEntry,
  type FilesAnswer,
  type RelativePath,
  type WorkspaceNames,
} from '@omne-harness/workspace-contract'
import { more, shelfPlaceOf, type ShelfPlace } from './cursor.ts'
import { at, joined, namedBy, rootOf, topOf } from './identity.ts'
import type { Looking } from './ports.ts'
import type { Reach } from './reach.ts'
import { deepest } from './placing.ts'
import { fileThing, workspaceThing } from './things.ts'

export const PAGE = 50
const LISTED_AT_ONCE = 500

type Files<P> = Reach<P>['files']
type Missing = NonNullable<FoundGiven['missing']>[number]
type Shelf = { things: MentionThing[]; missing: Missing[]; end: NonNullable<FoundGiven['end']> }

export const reasonOf = (answer: Exclude<FilesAnswer<unknown>, { kind: 'read' }>): string =>
  answer.kind === 'refused' || answer.kind === 'instance-unavailable' ? answer.reason : answer.kind

const NO_ANSWER = Object.freeze({ kind: 'unavailable' as const, diagnostic: 'no answer in time' })

/** One place that does not answer holds up none of the others. */
export async function inTime<T>(
  answer: Promise<FilesAnswer<T>>,
  { late }: Readonly<{ late: AbortSignal }>,
): Promise<FilesAnswer<T>> {
  const made = await unlessAborted(answer, late)
  return made === ABORTED ? NO_ANSWER : made
}

export function fileAt(root: MentionRoot, path: string): FileAt | null {
  const parsed = workspaceCodec.parse(root.workspace)
  return parsed.ok ? { workspace: parsed.value, instance: at(root), path } : null
}

const NONE: ReadonlySet<RelativePath> = new Set()

/** Which of these paths a file tool would read. */
export async function readableIn<P>(
  names: WorkspaceNames<P>,
  given: Looking<P>,
  root: MentionRoot,
  paths: readonly RelativePath[],
): Promise<ReadonlySet<RelativePath>> {
  const place = fileAt(root, topOf(root))
  if (place === null || paths.length === 0) return NONE
  const found = await inTime(names.readable(given, place, paths), given)
  return found.kind === 'read' ? found.value : NONE
}

/** What is at hand and still there, in the order it was told of. */
export async function atHand<P>(
  { files, names }: Reach<P>,
  given: Looking<P>,
  recent: MentionFinding['recent'],
): Promise<readonly MentionThing[]> {
  const looked = recent.map(async ({ identity, why }): Promise<MentionThing | null> => {
    const name = namedBy(identity)
    const root = name === null ? undefined : rootOf(given, name)
    if (name === null || root === undefined) return null
    if (name.path === null) return workspaceThing(root, root.directory, { why })
    const [path, place] = [relativePath(name.path), fileAt(root, name.path)]
    if (path === null || place === null) return null
    const found = await inTime(files.look(given, place), given)
    if (found.kind !== 'read') return null
    if (!(await readableIn(names, given, root, [path])).has(path)) return null
    return fileThing(root, path, found.value.kind, { why, isIgnored: found.value.ignored })
  })
  return (await Promise.all(looked)).filter(thing => thing !== null)
}

/** The next level of a directory, on from a name, until `take` has enough or time is over. */
async function level<P>(
  files: Files<P>,
  given: Looking<P>,
  root: MentionRoot,
  directory: RelativePath,
  from: string | null,
  take: (entry: FileEntry, path: RelativePath) => boolean,
): Promise<{ after: string | null; missing?: string }> {
  const place = fileAt(root, directory)
  if (place === null) return { after: null }
  for (let after = from; ;) {
    const asked = { limit: LISTED_AT_ONCE, ...(after !== null && { after }) }
    const listed = await inTime(files.list(given, place, asked), given)
    if (listed.kind !== 'read') return { after: null, missing: reasonOf(listed) }
    const { entries, next } = listed.value
    for (const entry of entries)
      if (!entry.ignored && !take(entry, joined(directory, entry.name)))
        return { after: entry.name }
    if (next === null) return { after: null }
    after = next
    if (given.signal.aborted) return { after }
  }
}

const keyOf = ({ workspace, instance, within }: MentionRoot): string =>
  JSON.stringify([workspace, instance, within])

/** With nothing typed: what is at hand, then the workspaces with the directories at their top. */
export async function shelf<P>(
  reach: Reach<P>,
  given: Looking<P>,
  { recent, after }: MentionFinding,
): Promise<Shelf> {
  const place = shelfPlaceOf(after)
  const things = place === null ? [...(await atHand(reach, given, recent))] : []
  const told = new Set(recent.map(({ identity }) => identity))
  const missing: Missing[] = place === null ? [...given.missing] : []
  const most = things.length + PAGE
  const put = (thing: MentionThing): void => {
    if (!told.has(thing.identity)) things.push(thing)
  }
  const { roots } = given
  const first = roots.findIndex(root => keyOf(root) === place?.root)
  for (const [index, root] of roots.entries()) {
    if (index < first) continue
    const from = index === first ? (place?.name ?? null) : null
    const here = (name: string | null): ShelfPlace => ({ root: keyOf(root), name })
    if (from === null) put(workspaceThing(root, root.directory))
    const isOther = (directory: string) =>
      roots.some(other => other !== root && other.directory === `${root.directory}/${directory}`)
    const read = await level(
      reach.files,
      given,
      root,
      topOf(root),
      from,
      ({ kind, name }, path) => {
        if (kind === 'directory' && !isOther(name)) put(fileThing(root, path, kind))
        return things.length < most
      },
    )
    if (read.missing !== undefined) missing.push({ name: root.name, reason: read.missing })
    if (read.after !== null)
      return {
        things,
        missing,
        end: more(here(read.after), things.length < most ? 'time' : 'page'),
      }
  }
  return { things, missing, end: { kind: 'all' } }
}

/** With nothing typed within a directory: what is in it. */
export async function inside<P>(
  { files, names }: Reach<P>,
  given: Looking<P>,
  root: MentionRoot,
  directory: RelativePath,
  after: string | null,
): Promise<Shelf> {
  const listed: Readonly<{ path: RelativePath; kind: FileEntry['kind'] }>[] = []
  const from = shelfPlaceOf(after)?.name ?? null
  const read = await level(files, given, root, directory, from, ({ kind }, path) => {
    listed.push({ path, kind })
    return listed.length < PAGE
  })
  const paths = listed.map(({ path }) => path)
  const there = await readableIn(names, given, root, paths)
  const things = listed.flatMap(({ path, kind }) => {
    if (!there.has(path)) return []
    const place = deepest(given, root, path)
    return [
      place === null || place.root === root
        ? fileThing(root, path, kind)
        : workspaceThing(place.root, place.root.directory),
    ]
  })
  const missing = read.missing === undefined ? [] : [{ name: root.name, reason: read.missing }]
  if (read.after === null) return { things, missing, end: { kind: 'all' } }
  const stopped = listed.length < PAGE ? 'time' : 'page'
  return { things, missing, end: more({ root: keyOf(root), name: read.after }, stopped) }
}
