import type { MentionThing, UnattachedThing } from '@omne-harness/session-contract'
import type {
  FoundGiven,
  MentionFinding,
  MentionRoot,
} from '@omne-harness/session-cordis-contract/cordis'
import { foldName, nameMatching, nameTerms, type NameMatched } from '@omne-harness/text-search'
import {
  relativePath,
  type NameMatch,
  type NamesFound,
  type RelativePath,
  type WorkspaceNames,
} from '@omne-harness/workspace-contract'
import { more, placeOf, START, type Place } from './cursor.ts'
import { identityOf, isOfGit, joined, toldElsewhere, topOf } from './identity.ts'
import type { Attachable, Looking, MentionPorts } from './ports.ts'
import { compared, firstOf, keyOf, without, type Candidate } from './ranking.ts'
import { ABORTED, unlessAborted } from '@omne-harness/time-source'
import { fileAt, inTime, PAGE, readableIn, reasonOf } from './shelf.ts'
import { fileThing, named, workspaceThing } from './things.ts'

type Files<P> = NonNullable<ReturnType<MentionPorts<P>['files']>>
export type Search<P> = Readonly<{
  files: Files<P>
  names: WorkspaceNames<P>
  attachable: MentionPorts<P>['attachable']
  given: Looking<P>
  asked: MentionFinding
  within: Readonly<{ root: MentionRoot; directory: RelativePath }> | null
}>

type Missing = Readonly<{ name: string; reason: string }>
type Read = Readonly<{ root: MentionRoot; index: number; found: NamesFound }>

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const rootKey = ({ workspace, instance, within }: MentionRoot): string =>
  JSON.stringify([workspace, instance, within])

const elsewhereIn = ({ root }: Read, reads: readonly Read[]): readonly RelativePath[] =>
  toldElsewhere(
    root,
    reads.map(read => read.root),
  )

const isUnder = (path: RelativePath, directory: RelativePath): boolean =>
  directory === '.' || path === directory || path.startsWith(`${directory}/`)

const wordsMatched = (words: string, name: string): NameMatched | null =>
  nameMatching(nameTerms(words), '')(foldName(name))

async function readRoots<P>(
  { names, given, asked, within }: Search<P>,
  walk: Place['walk'],
): Promise<Readonly<{ reads: readonly Read[]; missing: readonly Missing[] }>> {
  const missing: Missing[] = []
  const roots = within === null ? given.roots : [within.root]
  const looked = await Promise.all(
    roots.map(async (root, index): Promise<Read | null> => {
      const place = fileAt(root, topOf(root))
      if (place === null) return null
      const after = walk?.root === rootKey(root) ? relativePath(walk.path) : null
      const { opening, words } = asked
      const finding = {
        opening,
        words,
        limit: PAGE,
        ...(within !== null && { below: within.directory }),
        ...(after !== null && { after }),
      }
      const found = await inTime(names.find(given, place, finding, given.signal), given)
      if (found.kind === 'read') return { root, index, found: found.value }
      missing.push({ name: root.name, reason: reasonOf(found) })
      return null
    }),
  )
  return { reads: looked.filter(read => read !== null), missing }
}

type Page = Readonly<{
  taken: readonly Candidate[]
  /** Null: that was the last of it. */
  next: Readonly<{ place: Place; stopped: 'page' | 'time' }> | null
}>

function candidatesOf(read: Read, elsewhere: readonly RelativePath[]) {
  return ({ path, kind, matched }: NameMatch): Candidate | null =>
    elsewhere.some(directory => isUnder(path, directory))
      ? null
      : { root: read.index, path, kind, name: nameOf(path), matched }
}

/** The best of the names that are held come first, whichever root they are in; then those of the roots that are walked, one root after the other. */
function pageOf<P>({ asked, within }: Search<P>, reads: readonly Read[], place: Place): Page {
  const recent = new Map(asked.recent.map(({ identity }, at) => [identity, at]))
  const rootAt = new Map(reads.map(({ index, root }) => [index, root]))
  const placed = (candidate: Candidate) =>
    keyOf(candidate, recent.get(identityOf(rootAt.get(candidate.root)!, candidate.path)))
  const held = reads.filter(({ found }) => !found.isWalked)
  const walked = reads.filter(({ found }) => found.isWalked)
  const isPartial = place.isPartial || held.some(({ found }) => !found.isAll)
  const make = (read: Read) => candidatesOf(read, within === null ? elsewhereIn(read, reads) : [])
  const first = firstOf<Candidate>(PAGE + 1)
  if (place.walk === null) {
    const offer = (candidate: Candidate): void => {
      const key = placed(candidate)
      if (place.best === null || compared(key, place.best) > 0) first.add(key, candidate)
    }
    for (const read of held) {
      const candidateOf = make(read)
      for (const match of read.found.matches) {
        const candidate = candidateOf(match)
        if (candidate !== null) offer(candidate)
      }
    }
    for (const { root, index } of within === null ? reads : []) {
      const matched = wordsMatched(asked.words, root.name)
      if (matched !== null)
        offer({ root: index, path: null, kind: 'directory', name: root.name, matched })
    }
  }
  const best = first.all()
  const taken = best.slice(0, PAGE).map(({ value }) => value)
  if (best.length > PAGE)
    return {
      taken,
      next: {
        place: { best: [...best[PAGE - 1]!.key], walk: null, isPartial },
        stopped: 'page',
      },
    }
  const resumed = walked.findIndex(({ root }) => rootKey(root) === place.walk?.root)
  for (const read of walked.slice(Math.max(resumed, 0))) {
    const candidateOf = make(read)
    const at = (path: RelativePath | null): Place => ({
      best: null,
      walk: { root: rootKey(read.root), path },
      isPartial,
    })
    let last: RelativePath | null = null
    for (const match of read.found.matches) {
      if (taken.length === PAGE) return { taken, next: { place: at(last), stopped: 'page' } }
      const candidate = candidateOf(match)
      if (candidate !== null) taken.push(candidate)
      last = match.path
    }
    if (read.found.next !== null)
      return {
        taken,
        next: { place: at(read.found.next), stopped: taken.length < PAGE ? 'time' : 'page' },
      }
  }
  return { taken, next: isPartial ? { place: START, stopped: 'time' } : null }
}

async function thingsOf<P>(
  { names: held, within, given }: Search<P>,
  reads: readonly Read[],
  taken: readonly Candidate[],
): Promise<readonly MentionThing[]> {
  const names = new Set(taken.map(({ name }) => name))
  const others = given.roots.length > 1 ? reads : []
  const holding = new Map(
    others.map(read => [read.index, read.found.holding(names, elsewhereIn(read, reads))]),
  )
  const isWhole = within === null && reads.length === given.roots.length
  const sameElsewhere = (index: number, name: string): boolean =>
    given.roots.length > 1 &&
    (!isWhole || [...holding].some(([at, held]) => at !== index && held?.has(name) !== false))
  const there = new Map(
    await Promise.all(
      reads.map(async ({ index, root }) => {
        const paths = taken.flatMap(({ root, path }) =>
          root === index && path !== null ? [path] : [],
        )
        return [index, await readableIn(held, given, root, paths)] as const
      }),
    ),
  )
  return taken.flatMap(({ root: index, path, kind, name, matched }) => {
    const { root } = reads.find(read => read.index === index)!
    if (path === null) return [workspaceThing(root, root.directory, { match: matched })]
    if (there.get(index)?.has(path) !== true) return []
    return [named(fileThing(root, path, kind, { match: matched }), sameElsewhere(index, name))]
  })
}

/** A path typed whole is found though it is ignored; what is of git itself never is. */
async function typedWhole<P>(
  { files, names, given, asked, within }: Search<P>,
  reads: readonly Read[],
): Promise<readonly MentionThing[]> {
  const typed = relativePath(asked.words.trim())
  if (typed === null || typed === '.' || isOfGit(typed)) return []
  const looked = reads.map(async ({ root, found }): Promise<MentionThing | null> => {
    const path = joined(within?.directory ?? topOf(root), typed)
    const place = fileAt(root, path)
    const looked = place === null ? null : await inTime(files.look(given, place), given)
    if (looked?.kind !== 'read' || (!looked.value.ignored && found.isAll)) return null
    if (!(await readableIn(names, given, root, [path])).has(path)) return null
    return named(
      fileThing(root, path, looked.value.kind, {
        match: 'path',
        isIgnored: looked.value.ignored,
      }),
      given.roots.length > 1,
    )
  })
  return (await Promise.all(looked)).filter(thing => thing !== null)
}

async function holdingFile<P>(
  { names, given, asked }: Search<P>,
  { workspace, instance, name, directory }: Attachable,
): Promise<Readonly<{ holds: string | null; isAll: boolean }>> {
  const root = { workspace, instance, name, directory, within: null } as MentionRoot
  const place = fileAt(root, '.')
  if (place === null) return { holds: null, isAll: true }
  const { opening, words } = asked
  const asking = { opening, words, limit: PAGE }
  const found = await inTime(names.find(given, place, asking, given.signal), given)
  if (found.kind !== 'read') return { holds: null, isAll: true }
  const best = firstOf<RelativePath>(PAGE)
  for (const { path, kind, matched } of found.value.matches)
    if (kind === 'file')
      best.add(keyOf({ root: 0, path, kind, name: nameOf(path), matched }, undefined), path)
  const paths = best.all().map(({ value }) => value)
  const there = await readableIn(names, given, root, paths)
  const first = paths.find(path => there.has(path))
  // One too large to hold is walked from its start each time: to ask again would find no more.
  const isAll = found.value.isAll || found.value.isWalked
  return { holds: first === undefined ? null : nameOf(first), isAll }
}

type Unattached = Readonly<{
  things: readonly UnattachedThing[]
  isAll: boolean
  missing: readonly Missing[]
}>
const UNTOLD: Missing = Object.freeze({ name: '没挂上的工作区', reason: 'unavailable' })

/** Workspaces the session has not attached: by their names, and of those used of late, by what is in them. */
async function unattached<P>(search: Search<P>): Promise<Unattached> {
  const { given, asked } = search
  const isAttached = (one: Pick<Attachable, 'instance'>) =>
    given.roots.some(({ instance }) => instance === one.instance)
  const known = await unlessAborted(search.attachable(given), given.late)
  if (known === null || known === ABORTED) return { things: [], isAll: true, missing: [UNTOLD] }
  const others = known.filter(one => !isAttached(one))
  let isAll = true
  const found = others.map(async (one): Promise<UnattachedThing | null> => {
    const { workspace, instance, name, directory } = one
    const attach = { workspace, instance }
    const match = wordsMatched(asked.words, name)
    if (match !== null)
      return { thing: workspaceThing(one, directory, { match, opens: false }), attach, holds: null }
    if (!asked.used.some(used => used.instance === instance && used.workspace === workspace))
      return null
    const held = await holdingFile(search, one)
    isAll &&= held.isAll
    return held.holds === null
      ? null
      : { thing: workspaceThing(one, directory, { opens: false }), attach, holds: held.holds }
  })
  const things = (await Promise.all(found)).filter(each => each !== null)
  const rank = ({ thing }: UnattachedThing): number =>
    thing.match === 'name-start' ? 0 : thing.match === 'name' ? 1 : 2
  const ranked = things.toSorted((one, other) => rank(one) - rank(other))
  return { things: ranked.slice(0, PAGE), isAll, missing: [] }
}

const NONE_UNATTACHED: Unattached = Object.freeze({ things: [], isAll: true, missing: [] })

export async function searched<P>(search: Search<P>): Promise<FoundGiven> {
  const { asked, given, within } = search
  const place = placeOf(asked.after)
  const isFirst = place.best === null && place.walk === null
  const [{ reads, missing }, others] = await Promise.all([
    readRoots(search, place.walk),
    isFirst && within === null ? unattached(search) : NONE_UNATTACHED,
  ])
  const { taken, next } = pageOf(search, reads, {
    ...place,
    isPartial: place.isPartial || !others.isAll,
  })
  const [whole, things] = await Promise.all([
    isFirst ? typedWhole(search, reads) : [],
    thingsOf(search, reads, taken),
  ])
  const told = new Set(whole.map(({ identity }) => identity))
  return {
    things: [...whole, ...without(things, told)],
    unattached: others.things,
    missing: isFirst ? [...given.missing, ...missing, ...others.missing] : [],
    end: next === null ? { kind: 'all' } : more(next.place, next.stopped),
  }
}
