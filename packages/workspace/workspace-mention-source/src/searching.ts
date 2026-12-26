import type { MentionThing, UnattachedThing } from '@omne-harness/session-contract'
import type {
  FoundGiven,
  MentionFinding,
  MentionGiven,
  MentionRoot,
} from '@omne-harness/session-cordis-contract/cordis'
import { foldName, nameMatching, nameTerms, type NameMatched } from '@omne-harness/text-search'
import {
  relativePath,
  type NameMatch,
  type NamesFound,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { more, placeOf, START, type Place } from './cursor.ts'
import { identityOf, isOfGit, joined, toldElsewhere, topOf } from './identity.ts'
import type { Attachable, Looking, MentionPorts } from './ports.ts'
import { deepest } from './placing.ts'
import { compared, firstOf, keyOf, without, type Candidate } from './ranking.ts'
import { ABORTED, unlessAborted } from '@omne-harness/time-source'
import type { Reach } from './reach.ts'
import { fileAt, inTime, PAGE, readableIn, reasonOf } from './shelf.ts'
import { fileThing, named, workspaceThing } from './things.ts'

export type Search<P> = Reach<P> &
  Readonly<{
    attachable(): Promise<readonly Attachable[] | null>
    canAttach: MentionPorts<P>['canAttach']
    given: Looking<P>
    asked: MentionFinding
    within: Within | null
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

type Within = Readonly<{ root: MentionRoot; directory: RelativePath }>
const rootsBelow = (
  given: Pick<MentionGiven, 'roots'>,
  { root, directory }: Within,
): readonly MentionRoot[] =>
  toldElsewhere(root, given.roots)
    .filter(path => path !== topOf(root) && isUnder(path, directory))
    .flatMap(path => {
      const place = deepest(given, root, path)
      return place === null || place.root === root ? [] : [place.root]
    })

async function readRoots<P>(
  { names, given, asked, within }: Search<P>,
  walk: Place['walk'],
): Promise<Readonly<{ reads: readonly Read[]; missing: readonly Missing[] }>> {
  const missing: Missing[] = []
  const roots = within === null ? given.roots : [within.root, ...rootsBelow(given, within)]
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
        ...(root === within?.root && { below: within.directory }),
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
  const make = (read: Read) => candidatesOf(read, elsewhereIn(read, reads))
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
    for (const { root, index } of reads.filter(read => read.root !== within?.root)) {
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
  const bases = within === null ? reads : reads.filter(({ root }) => root === within.root)
  const looked = bases.map(async (read): Promise<MentionThing | null> => {
    const base = joined(within?.directory ?? topOf(read.root), typed)
    const { root, path } = deepest(given, read.root, base) ?? { root: read.root, path: base }
    const found = reads.find(each => each.root === root)?.found
    if (path === null || found === undefined) return null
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
  const things = (await Promise.all(looked)).filter(thing => thing !== null)
  return things.filter(
    ({ identity }, at) => things.findIndex(each => each.identity === identity) === at,
  )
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
  const known = await unlessAborted(search.attachable(), given.late)
  if (known === null || known === ABORTED) return { things: [], isAll: true, missing: [UNTOLD] }
  const others = known.filter(one => !isAttached(one))
  const rank = ({ thing }: UnattachedThing): number =>
    thing.match === 'name-start' ? 0 : thing.match === 'name' ? 1 : 2
  const named = others
    .flatMap((one): UnattachedThing[] => {
      const { workspace, instance, name, directory } = one
      const match = wordsMatched(asked.words, name)
      if (match === null) return []
      const thing = workspaceThing(one, directory, { match, opens: false })
      return [{ thing, attach: { workspace, instance }, holds: null }]
    })
    .toSorted((one, other) => rank(one) - rank(other))
    .slice(0, PAGE)
  const may = await Promise.all(
    named.map(({ attach }) => unlessAborted(search.canAttach(given, attach), given.late)),
  )
  const isUsed = ({ workspace, instance }: Attachable) =>
    asked.used.some(used => used.instance === instance && used.workspace === workspace)
  const looked = await Promise.all(
    others
      .filter(one => isUsed(one) && wordsMatched(asked.words, one.name) === null)
      .map(async one => ({ one, ...(await holdingFile(search, one)) })),
  )
  const holding = looked.flatMap(({ one, holds }): UnattachedThing[] => {
    if (holds === null) return []
    const { workspace, instance, directory } = one
    const thing = workspaceThing(one, directory, { opens: false })
    return [{ thing, attach: { workspace, instance }, holds }]
  })
  return {
    things: [...named.filter((_, at) => may[at] === true), ...holding].slice(0, PAGE),
    isAll: looked.every(({ isAll }) => isAll),
    missing: [],
  }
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
