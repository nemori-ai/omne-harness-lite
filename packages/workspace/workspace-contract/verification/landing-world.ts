import {
  alsoAside,
  NO_WORK,
  endOfRound,
  fileCame,
  hasWritten,
  lookedAfterStop,
  peopleHave,
  roundsOf,
  startRound,
  undoingOf,
  namesKnownAfterStop,
  respelled,
  respellingsIn,
  type FileAhead,
  type FileState,
  type LandedFile,
  type LandingRound,
  type LandingWork,
  type Respelling,
  type RoundEnd,
} from '../src/landing-work.ts'
import { copyAfterLanding, onCopy, type CopyOperation, type CopyState } from '../src/copy-states.ts'
import type { RelativePath } from '../src/files.ts'

/** What a file holds is the set of the edits in it, as its text; an empty one is no file. */
export type Path = 'p' | 'q'
export type Tree = Readonly<Record<Path, string>>
export const PATHS: readonly Path[] = ['p', 'q']
export const EMPTY: Tree = { p: '', q: '' }

export const edits = (text: string): readonly string[] => (text === '' ? [] : text.split('+'))
export const all = (tree: Tree): readonly string[] => PATHS.flatMap(path => edits(tree[path]))
const textOf = (ids: readonly string[]): string => [...new Set(ids)].toSorted().join('+')
export const plus = (text: string, id: string): string => textOf([...edits(text), id])

export const merged = (base: string, left: string, right: string): string => {
  const [b, l, r] = [edits(base), edits(left), edits(right)]
  return textOf([
    ...l.filter(id => r.includes(id) || !b.includes(id)),
    ...r.filter(id => !b.includes(id)),
  ])
}

export type Pairs = readonly (readonly [string, string])[]
export const inPairs = (pairs: Pairs, one: string, other: string): boolean =>
  pairs.some(([a, b]) => (a === one && b === other) || (a === other && b === one))

/** As git has it of files that come and go: gone on one side and changed on the other, or there on both without having been. */
function isTorn(base: string, left: string, right: string): boolean {
  if (left === base || right === base || left === right) return false
  return [base, left, right].includes('')
}

/** The edits of `left` that touch a place `right` touched too, each in its own way. */
export function clashing(
  pairs: Pairs,
  base: string,
  left: string,
  right: string,
): readonly string[] {
  const [b, l, r] = [edits(base), edits(left), edits(right)]
  const came = r.filter(id => !l.includes(id) && !b.includes(id))
  const went = b.filter(id => !r.includes(id))
  const added = l.filter(id => !r.includes(id) && !b.includes(id))
  const removed = b.filter(id => !l.includes(id))
  return [
    ...added.filter(id => [...came, ...went].some(other => inPairs(pairs, id, other))),
    ...removed.filter(id => came.some(other => inPairs(pairs, id, other))),
  ]
}

const state = (text: string): FileState => (text === '' ? null : text)
const text = (held: FileState): string => held ?? ''
/** They differ in case alone, so that some disks take them for one. */
const NAMES: Readonly<Record<Path, string>> = { p: 'readme', q: 'README' }
export const pathOf = (at: Path) => NAMES[at] as RelativePath
const sayPath = (at: RelativePath): Path => (at === pathOf('p') ? 'p' : 'q')

/** The decisions of the source, over the words of the model. A broken variant replaces one of them. */
type Leftover = Readonly<{ at: Path; text: string; also?: string }> | null
type Aside = LandingWork['aside'][number]
export const RULES = {
  people(work: LandingWork, at: Path, now: string): string {
    const [aside, ...others] = work.aside.filter(each => sayPath(each.path) === at)
    if (aside === undefined) return now
    const { from, merges } = peopleHave(aside, state(now))
    const first = merges.reduce(
      (left, { base, right }) => merged(text(base), left, text(right)),
      text(from),
    )
    return others.reduce(
      (left, { written, theirs }) => merged(text(written.now), left, text(theirs)),
      first,
    )
  },
  start: (work: LandingWork, now: Tree, people: Tree, into: Tree): LandingWork =>
    startRound(
      work,
      PATHS.map((at): FileAhead => ({
        path: pathOf(at),
        now: state(now[at]),
        people: state(people[at]),
        into: state(into[at]),
      })),
    ),
  expects: (work: LandingWork, at: Path): string | null => {
    const file = work.files.find(each => sayPath(each.path) === at)
    return file?.came === 'left' ? text(file.now) : null
  },
  /** Another file is written before this one. */
  isBefore: (work: LandingWork, at: Path): boolean =>
    sayPath(work.files.find(({ came }) => came === 'left')!.path) !== at,
  writes: (work: LandingWork, at: Path): string =>
    text(work.files.find(each => sayPath(each.path) === at)!.into),
  came: (work: LandingWork, at: Path, theirs: string | null | 'elsewhere'): LandingWork =>
    fileCame(
      work,
      pathOf(at),
      theirs === 'elsewhere' ? { kind: 'elsewhere' } : { kind: 'written', theirs },
    ),
  /** Another wrote there in the same instant. */
  also: (work: LandingWork, at: Path, theirs: string): LandingWork =>
    alsoAside(work, pathOf(at), theirs),
  end: endOfRound,
  /** `leftover`: what was in the file until then, which the stop left beside it. If the system did not know it, somebody wrote it in that instant. */
  stopped(
    begun: LandingWork,
    src: Tree,
    leftover: Leftover,
    {
      noted,
      since,
      isOne,
    }: Readonly<{
      noted: LandingWork['aside']
      since: readonly RelativePath[]
      isOne: boolean
    }>,
    isAskedFirst = false,
  ): LandingWork {
    const holds = (at: RelativePath) => state(src[sayPath(at)])
    const first = isAskedFirst || !isOne ? begun : namesKnownAfterStop(begun, holds)
    const written = since.reduce(
      (sofar, path) => fileCame(sofar, path, { kind: 'written', theirs: null }),
      first,
    )
    const known = noted.reduce(
      (sofar, { path, theirs }: Aside, index) =>
        noted.slice(0, index).some(each => each.path === path)
          ? alsoAside(sofar, path, theirs)
          : fileCame(sofar, path, { kind: 'written', theirs }),
      written,
    )
    if (leftover === null) return lookedAfterStop(known, holds)
    const [at, theirs] = [pathOf(leftover.at), leftover.text]
    const isOurs = text(known.files.find(file => file.path === at)?.now ?? null) === theirs
    const found = isOurs ? known : fileCame(known, at, { kind: 'written', theirs })
    const both = leftover.also === undefined ? found : alsoAside(found, at, leftover.also)
    return lookedAfterStop(both, holds)
  },
  rounds: roundsOf,
  hasWritten,
}
export type Rules = typeof RULES

/** The source after an undoing, or null where it does not come apart from what was done since. */
export function undone(
  pairs: Pairs,
  rounds: readonly LandingRound[],
  now: Tree,
  { isWrittenOver = false, isOfFiles = false } = {},
): Tree | null {
  let tree = now
  if (isWrittenOver)
    return rounds.flat().reduce((all, file) => {
      return { ...all, [sayPath(file.path)]: text(file.before) }
    }, tree)
  const sides = rounds.map(round => ({
    before: round.map(({ path, before }) => ({ path, state: before })),
    after: round.map(({ path, after }) => ({ path, state: after })),
  }))
  for (const { base, toward } of undoingOf(sides))
    for (const [index, { path: at, state: was }] of base.entries()) {
      const [here, left] = [sayPath(at), text(toward[index]!.state)]
      if (isOfFiles && isTorn(text(was), tree[here], left)) return null
      if (clashing(pairs, text(was), tree[here], left).length > 0) return null
      tree = { ...tree, [here]: merged(text(was), tree[here], left) }
    }
  return tree
}

const inRound = (round: LandingRound, side: 'before' | 'after'): readonly string[] =>
  round.flatMap(file => edits(text(file[side])))
const without = (ids: readonly string[], others: readonly string[]) =>
  ids.filter(id => !others.includes(id))

/** What went from one file to another is neither brought nor taken out. */
export const brought = (rounds: readonly LandingRound[]): readonly string[] =>
  rounds.flatMap(round => without(inRound(round, 'after'), inRound(round, 'before')))

export const tookOut = (rounds: readonly LandingRound[]): readonly string[] =>
  rounds.flatMap(round => without(inRound(round, 'before'), inRound(round, 'after')))

export const asideOf = (work: LandingWork): readonly string[] =>
  work.aside.flatMap(({ theirs }) => edits(theirs))

export type CopyName = 'a' | 'b'
type Each<T> = Readonly<Record<CopyName, T>>
type Edit = Readonly<{ id: string; by: CopyName | 'person'; path: Path }>

/** What may happen, and how often. A broken variant turns one of the last ones around. */
export type Plan = Readonly<{
  edits: readonly Edit[]
  clashes?: Pairs
  /** They touch different places and do not work together: the check sees it. */
  breaks?: Pairs
  /** What an agent makes of its own edit when it settles. */
  again: Readonly<Record<string, string>>
  undoings: number
  races: number
  stops: number
  landings: number
  goesBack?: boolean
  /** How often, where that is not to go on for good. */
  goings?: number
  /** The source goes into the copy one file after the other, and so often it is gone meanwhile and the landing ends. */
  goesAway?: number
  /** The copy is discarded while its landing has written nothing, and brought back. */
  discards?: true
  /** With this goes what was known of the half. */
  forgetsHalf?: 'is gone' | 'discard'
  /** The copy goes back from half of it, and stands at half of it, as though that were a state of its own. */
  standsAtHalf?: true
  /** Before a step of its agent, a copy of which a part is in the source takes in what is there. */
  takesInMidway?: true
  /** After a stop it is asked first what is nobody's, and then what is known. */
  asksFirst?: true
  /** What was set aside is let go before it is on record that somebody is told of it. */
  letsGoFirst?: true
  /** The agent gives the file `p` the name `q`. */
  renames?: true
  /** The agent removes the file `p`. */
  removes?: true
  /** The source can be written no more in the middle, so often: the landing ends with a part there. */
  cannot?: number
  /** What is wrong with a removal that a landing had not done when it stopped. */
  removal?:
    | 'done although it is out'
    | 'done where somebody writes at the new name'
    | 'done again blindly'
  /** The disk of the source takes both names for one. */
  folds?: true
  /** There one is taken away before the other comes, instead of only getting its name. */
  respellsLate?: true
  /** What was undone is brought in again, by undoing the undoing. */
  redoes?: true
  redoWritesOver?: true
  isHalfRecorded?: false
  rules?: Partial<Rules>
  isChecked?: false
  isCompared?: false
  isRecorded?: false
  clashIsTakenIn?: true
  baseStays?: true
}>

type Doing = Readonly<
  {
    at: 'look' | 'write' | 'wait'
    work: LandingWork
    into: Tree
    /** The round as it was begun: that is on record, and how far it came is not. */
    begun?: LandingWork
    /** What does not go into the file any more, and the agent is to be told of. */
    telling?: readonly string[]
  } & ({ kind: 'landing'; who: CopyName } | { kind: 'undoing'; of: number; isGivingBack?: true })
>
type Landed = Readonly<{ of: number | null; rounds: readonly LandingRound[] }>

export type World = Readonly<{
  src: Tree
  dir: Each<Tree>
  base: Each<Tree>
  copy: Each<CopyState>
  mark: Readonly<{ dir: Tree; base: Tree }> | null
  goings: number
  /** Where it went back from. */
  wentFrom: Readonly<{ dir: Tree; base: Tree }> | null
  /** What is on its way into a copy, and which files of it are there. */
  half: Each<Readonly<{ left: Tree; into: Tree; base: Tree; done: readonly Path[] }> | null>
  away: number
  cannot: number
  /** The agent removed the file `p`, or gave it another name. `stopped`: which landing was to do so, and did not. */
  removed: Readonly<{ in: CopyName; was: readonly string[]; stopped?: number }> | null
  /** Which landing was to remove it and stopped before, and whether that is known to be out. */
  removalLeft: Readonly<{ in: CopyName; by: number; was: string; isOut: boolean }> | null
  doing: Doing | null
  log: readonly Landed[]
  made: readonly string[]
  dropped: readonly string[]
  safe: readonly string[]
  kept: readonly string[]
  undone: readonly string[]
  races: number
  stops: number
  leftover: Leftover
  /** The names the system took away since it began. */
  gone: readonly Path[]
  /** The first promise a step broke. */
  broken: string
}>

const OPEN: CopyState = { kind: 'open' }
export const START: World = {
  src: EMPTY,
  dir: { a: EMPTY, b: EMPTY },
  base: { a: EMPTY, b: EMPTY },
  copy: { a: OPEN, b: OPEN },
  mark: null,
  goings: 0,
  wentFrom: null,
  half: { a: null, b: null },
  away: 0,
  cannot: 0,
  removed: null,
  removalLeft: null,
  doing: null,
  log: [],
  made: [],
  dropped: [],
  safe: [],
  kept: [],
  undone: [],
  races: 0,
  stops: 0,
  leftover: null,
  gone: [],
  broken: '',
}

/** Null when the copy does not take the operation. */
function moved(copy: CopyState, operation: CopyOperation, hasChanges = true): CopyState | null {
  const decision = onCopy(copy, operation, { hasChanges, hasMarkers: false, nowMs: 0, keepMs: 1 })
  return decision.kind === 'do' ? decision.next : null
}

const add = (ids: readonly string[], more: readonly string[]) =>
  [...new Set([...ids, ...more])].toSorted()
const trees = (of: (at: Path) => string): Tree => ({ p: of('p'), q: of('q') })
const breaks = (world: World, what: string): World =>
  world.broken ? world : { ...world, broken: what }

export type InCopy =
  | 'take in early'
  | 'rename'
  | 'remove'
  | 'finish'
  | 'begin'
  | 'rework'
  | 'discard'
  | 'bring back'
export type InSource =
  | 'settle'
  | 'bring p'
  | 'bring q'
  | 'is gone'
  | 'cannot go on'
  | 'close'
  | 'stop'
  | 'stop waiting'

const started = (into: Tree, work: LandingWork) =>
  ({ at: 'write', into, work, begun: work }) as const

export function landingModel(plan: Plan) {
  const rules: Rules = { ...RULES, ...plan.rules }
  const clashes = plan.clashes ?? []
  const agents = new Set([
    ...plan.edits.filter(({ by }) => by !== 'person').map(({ id }) => id),
    ...Object.values(plan.again),
  ])
  const own = (who: CopyName) =>
    plan.edits
      .filter(({ by }) => by === who)
      .flatMap(({ id }) => [id, ...(plan.again[id] === undefined ? [] : [plan.again[id]])])
  const doesBreak = (tree: Tree) => {
    const ids = all(tree)
    return (plan.breaks ?? []).some(pair => pair.every(id => ids.includes(id)))
  }

  /** Under which name a file is there: of two that are one, whichever it has. */
  const nameIn = (tree: Tree, at: Path): Path => {
    const other = at === 'p' ? 'q' : 'p'
    return plan.folds === true && tree[at] === '' && tree[other] !== '' ? other : at
  }
  const isOfFiles = plan.renames === true || plan.removes === true
  const isMerged = (base: string, left: string, right: string) =>
    !(isOfFiles && isTorn(base, left, right)) && clashing(clashes, base, left, right).length === 0
  const isTwice = ({ p, q }: Tree) => plan.folds === true && p !== '' && q !== ''

  function edit(world: World, index: number): World {
    const made = plan.edits[index]
    if (made === undefined || world.made.includes(made.id)) return world
    const { id, by, path: at } = made
    const next = { ...world, made: add(world.made, [id]) }
    const one = by === 'person' ? world.src : world.dir[by]
    const there = nameIn(one, at)
    const now = { ...one, [there]: plus(one[there], id) }
    if (by === 'person') return { ...next, src: now }
    const dir = now
    return { ...next, dir: { ...world.dir, [by]: dir } }
  }

  function takeInEarly(world: World, who: CopyName): World {
    const isTaken = plan.takesInMidway === true && world.copy[who].kind === 'rework'
    if (!isTaken && moved(world.copy[who], 'take-in') === null) return world
    if (world.half[who] !== null) return whole(world, who)
    const { src } = world
    const { base, dir, removalLeft } = countedAs(world, who, src)
    const isClean = (at: Path) => isMerged(base[at], dir[at], src[at])
    return {
      ...world,
      removalLeft,
      dir: {
        ...world.dir,
        [who]: trees(at => (isClean(at) ? merged(base[at], dir[at], src[at]) : dir[at])),
      },
      base: {
        ...world.base,
        [who]: trees(at => (isClean(at) || plan.clashIsTakenIn === true ? src[at] : base[at])),
      },
    }
  }

  function rename(world: World, who: CopyName): World {
    const { p, q } = world.dir[who]
    if (plan.renames !== true || world.removed !== null || world.copy[who].kind !== 'open')
      return world
    if (p === '' || q !== '') return world
    const removed = { in: who, was: edits(p) }
    return { ...world, removed, dir: { ...world.dir, [who]: { p: '', q: p } } }
  }

  function remove(world: World, who: CopyName): World {
    const { p, q } = world.dir[who]
    const isAtWork = world.copy[who].kind === 'open' || world.copy[who].kind === 'rework'
    if (plan.removes !== true || world.removed !== null || !isAtWork || p === '') return world
    const removed = { in: who, was: edits(p) }
    return { ...world, removed, dir: { ...world.dir, [who]: { p: '', q } } }
  }

  function finish(world: World, who: CopyName): World {
    if (world.copy[who].kind === 'rework') return world
    const has = PATHS.some(at => world.dir[who][at] !== world.base[who][at])
    const next = has ? moved(world.copy[who], 'finish') : null
    return next === null ? world : { ...world, copy: { ...world.copy, [who]: next } }
  }

  function begin(world: World, who: CopyName): World {
    if (world.doing !== null || world.copy[who].kind !== 'landing') return world
    if (world.log.length >= plan.landings) return world
    return {
      ...world,
      gone: [],
      doing: { kind: 'landing', who, at: 'look', work: NO_WORK, into: EMPTY },
    }
  }

  const isRecorded = (doing: Doing) => doing.at !== 'look' || rules.hasWritten(doing.work)

  function undo(world: World, of: number): World {
    const landed = world.log[of]
    if (landed === undefined || (landed.of !== null && plan.redoes !== true)) return world
    if (world.doing !== null && (world.doing.kind === 'undoing' || isRecorded(world.doing)))
      return world
    const undoings = world.log.filter(each => each.of !== null)
    if (undoings.length >= plan.undoings || undoings.some(each => each.of === of)) return world
    return {
      ...world,
      gone: [],
      doing: { kind: 'undoing', of, at: 'look', work: NO_WORK, into: EMPTY },
    }
  }

  /** Two people wrote at one place: no merge has both. */
  function isApart({ theirs, written }: LandingWork['aside'][number], now: string): boolean {
    const byPeople = clashes.filter(pair => pair.every(id => !agents.has(id)))
    return clashing(byPeople, text(written.now), text(theirs), now).length > 0
  }

  function settleLanding(world: World, doing: Extract<Doing, { kind: 'landing' }>): World {
    const { who } = doing
    if (world.half[who] !== null) return world
    const apart = doing.work.aside.filter(each => isApart(each, world.src[sayPath(each.path)]))
    const work = { ...doing.work, aside: doing.work.aside.filter(each => !apart.includes(each)) }
    const telling = apart.flatMap(({ theirs }) => edits(theirs))
    if (apart.length > 0 && plan.letsGoFirst === true)
      return { ...world, doing: { ...doing, work } }
    if (apart.length > 0 && doing.telling === undefined)
      return { ...world, doing: { ...doing, telling } }
    const people = trees(at => {
      const outOfIt = apart.find(({ path }) => sayPath(path) === at)?.written
      return outOfIt === undefined
        ? rules.people(work, at, world.src[at])
        : merged(text(outOfIt.into), text(outOfIt.people), world.src[at])
    })
    const { base, dir, removalLeft } = countedAs(world, who, people)
    // What the agent removed and another changed is there again for it to look at.
    const isBack = (at: Path) => isOfFiles && dir[at] === '' && isTorn(base[at], '', people[at])
    const into = trees(at => (isBack(at) ? people[at] : merged(base[at], dir[at], people[at])))
    const isClean =
      apart.length === 0 &&
      !isTwice(into) &&
      PATHS.every(at => isMerged(base[at], dir[at], people[at]))
    const next: World = {
      ...world,
      removalLeft,
      ...(isBack('p') && { removalLeft: null, removed: null }),
      dir: { ...world.dir, [who]: into },
      base: { ...world.base, [who]: people },
    }
    const isNew = PATHS.some(at => people[at] !== base[at])
    if (isClean && plan.goesAway !== undefined && isNew) {
      const half = { left: dir, into, base: people, done: [] }
      return { ...world, half: { ...world.half, [who]: half } }
    }
    if (isClean && (plan.isChecked === false || !doesBreak(into)))
      return {
        ...next,
        doing: { ...doing, ...started(into, rules.start(work, world.src, people, into)) },
      }
    const isPartly = rules.hasWritten(work)
    const { telling: _told, ...rest } = doing
    return {
      ...next,
      safe: add(next.safe, telling),
      copy: { ...world.copy, [who]: copyAfterLanding('sent-back', isPartly) },
      doing: isPartly ? { ...rest, work, at: 'wait' } : null,
    }
  }

  const bring = (world: World, at: Path): World =>
    world.doing?.kind === 'landing' ? broughtIn(world, world.doing.who, at) : world

  /** Whoever goes on with it brings in the rest. */
  const whole = (world: World, who: CopyName): World =>
    PATHS.reduce((sofar, at) => broughtIn(sofar, who, at), world)

  /** Whoever writes there meanwhile, that is merged. */
  function broughtIn(world: World, who: CopyName, at: Path): World {
    const half = world.half[who]
    if (half === null || half.done.includes(at)) return world
    const now = world.dir[who]
    const dir = { ...now, [at]: merged(half.left[at], now[at], half.into[at]) }
    const done = PATHS.filter(path => path === at || half.done.includes(path))
    const isAll = done.length === PATHS.length
    return {
      ...world,
      dir: { ...world.dir, [who]: dir },
      base: isAll ? { ...world.base, [who]: half.base } : world.base,
      half: { ...world.half, [who]: isAll ? null : { ...half, done } },
    }
  }

  function isGone(world: World): World {
    const { doing } = world
    if (doing?.kind !== 'landing' || doing.at !== 'look' || rules.hasWritten(doing.work))
      return world
    if (world.away >= (plan.goesAway ?? 0)) return world
    const { who } = doing
    const half = plan.forgetsHalf === 'is gone' ? { ...world.half, [who]: null } : world.half
    const copy = { ...world.copy, [who]: copyAfterLanding('stopped', false) }
    return { ...world, away: world.away + 1, doing: null, half, copy }
  }

  /** What of it is there by then counts as landed. */
  function cannotGoOn(world: World): World {
    const { doing } = world
    if (doing?.kind !== 'landing' || doing.at !== 'write') return world
    if (world.cannot >= (plan.cannot ?? 0) || !rules.hasWritten(doing.work)) return world
    const { who } = doing
    const after = new Map(
      rules.rounds(doing.work).flatMap(round => round.map(file => [file.path, text(file.after)])),
    )
    const isUnsaid = ({ path, people }: LandingWork['files'][number]) =>
      people === null && !after.has(path) && world.src[sayPath(path)].includes('m1')
    if (doing.work.files.some(isUnsaid))
      return breaks(world, 'a name came and that is not on record')
    const base = trees(at => after.get(pathOf(at)) ?? world.base[who][at])
    const { removalLeft: left } = world
    const isToGo =
      world.removed?.in === who && left === null && doing.into.p === '' && world.src.p !== ''
    return {
      ...leaveHalf(world, doing),
      cannot: world.cannot + 1,
      ...(isToGo && {
        removed: { ...world.removed!, stopped: world.log.length },
        removalLeft: { in: who, by: world.log.length, was: base.p, isOut: false },
      }),
      base: { ...world.base, [who]: base },
      copy: { ...world.copy, [who]: copyAfterLanding('stopped', true) },
    }
  }

  const isOut = (world: Pick<World, 'log'>, landed: number): boolean =>
    world.log.some(({ of }, at) => of === landed && !isOut(world, at))

  /** What its agent removed goes, but not once a landing that was to remove it is taken out. */
  function mayRemove({ removed, ...world }: World, who: CopyName): readonly string[] {
    if (plan.removes !== true || removed?.in !== who) return []
    const isKept = removed.stopped !== undefined && isOut(world, removed.stopped)
    return isKept ? [] : removed.was
  }

  /** As the copy is to be counted where a landing stopped before it removed what it was to remove: out, it had never to; in again, it has to again. */
  function countedAs(
    world: World,
    who: CopyName,
    people: Tree,
  ): Pick<World, 'removalLeft'> & Readonly<{ base: Tree; dir: Tree }> {
    const [base, dir, left] = [world.base[who], world.dir[who], world.removalLeft]
    const { removal } = plan
    const same = { base, dir, removalLeft: left }
    if (left?.in !== who || removal === 'done although it is out') return same
    const isGone = plan.renames === true && !left.isOut && base.q !== '' && people.q === ''
    const isSeen = removal !== 'done where somebody writes at the new name'
    const isNowOut = isSeen && isOut(world, left.by)
    const stays = dir.p === '' ? { ...base, p: '' } : base
    if (isNowOut === left.isOut) return isGone ? { base: stays, dir, removalLeft: null } : same
    const removalLeft = { ...left, isOut: isNowOut }
    if (isNowOut) return { base: stays, dir, removalLeft }
    const isAsItWas = [base.p, dir.p, people.p].every(now => now === left.was)
    const goes = isAsItWas || removal === 'done again blindly'
    return { base, dir: goes ? { ...dir, p: '' } : dir, removalLeft }
  }

  function settleUndoing(world: World, doing: Extract<Doing, { kind: 'undoing' }>): World {
    const { of, work } = doing
    const people = trees(at => rules.people(work, at, world.src[at]))
    const { rounds } = world.log[of]!
    const isWrittenOver = plan.redoWritesOver === true && world.log[of]!.of !== null
    const into = undone(clashes, rounds, people, { isWrittenOver, isOfFiles })
    if (into === null || isTwice(into)) {
      // What a person wrote in the very instant of the undoing is in the source again before it is left.
      if (work.aside.length === 0) return leaveHalf(world, doing)
      const given = rules.start(work, world.src, people, people)
      return {
        ...world,
        doing: { ...doing, isGivingBack: true, ...started(people, given) },
      }
    }
    return {
      ...world,
      undone: add(world.undone, brought(world.log[of]!.rounds)),
      doing: { ...doing, ...started(into, rules.start(work, world.src, people, into)) },
    }
  }

  function settle(world: World): World {
    const { doing } = world
    if (doing?.at !== 'look') return world
    return doing.kind === 'landing' ? settleLanding(world, doing) : settleUndoing(world, doing)
  }

  /** The agent settles it in its copy: its own edit gives way to one that fits. */
  function rework(world: World, who: CopyName): World {
    if (world.copy[who].kind !== 'rework') return world
    const there = [...all(world.dir[who]), ...all(world.base[who])]
    const [ours, pairs] = [own(who), [...clashes, ...(plan.breaks ?? [])]]
    const mine = all(world.dir[who]).filter(
      id =>
        ours.includes(id) &&
        plan.again[id] !== undefined &&
        there.some(other => inPairs(pairs, id, other)),
    )
    const settled = (text: string) =>
      edits(text).reduce((sofar, id) => plus(sofar, mine.includes(id) ? plan.again[id]! : id), '')
    const { doing } = world
    const isWaiting = doing?.kind === 'landing' && doing.who === who && doing.at === 'wait'
    return {
      ...world,
      dir: { ...world.dir, [who]: trees(at => settled(world.dir[who][at])) },
      made: add(
        world.made,
        mine.map(id => plan.again[id]!),
      ),
      dropped: add(world.dropped, mine),
      copy: { ...world.copy, [who]: moved(world.copy[who], 'finish')! },
      doing: isWaiting ? { ...doing, at: 'look' } : doing,
    }
  }

  function leaveHalf(world: World, doing: Doing): World {
    const rounds = rules.rounds(doing.work)
    const of = doing.kind === 'undoing' ? doing.of : null
    return {
      ...world,
      doing: null,
      safe: add(world.safe, asideOf(doing.work)),
      log:
        rounds.length > 0 && (of === null || plan.isHalfRecorded !== false)
          ? [...world.log, { of, rounds }]
          : world.log,
    }
  }

  function stopWaiting(world: World): World {
    const { doing } = world
    if (doing?.kind !== 'landing' || doing.at !== 'wait') return world
    const stopped = copyAfterLanding('stopped', rules.hasWritten(doing.work))
    return { ...leaveHalf(world, doing), copy: { ...world.copy, [doing.who]: stopped } }
  }

  /** What the step took out of the source has to be its to take. */
  function writing(world: World, doing: Doing, at: Path, was: string): World {
    const into = rules.writes(doing.work, at)
    const next = {
      ...world,
      src: { ...world.src, [at]: into },
      gone: goneAfter(world, { [at]: into }),
    }
    const gone = edits(was).filter(id => !edits(into).includes(id))
    const { rounds: undone = [] } = doing.kind === 'undoing' ? world.log[doing.of]! : {}
    const itsOwn = doing.kind === 'undoing' && doing.isGivingBack === true ? tookOut(undone) : []
    // One landing brought the file under its new name and another took the first one away: each is undone by itself.
    const others = doing.kind === 'undoing' ? world.log.filter((_, at) => at !== doing.of) : []
    const inTwo = others.flatMap(({ rounds }) =>
      rounds
        .flat()
        .flatMap(({ before, after }) => without(edits(text(before)), edits(text(after)))),
    )
    const may =
      doing.kind === 'undoing'
        ? [...brought(undone), ...itsOwn].filter(id => agents.has(id) || inTwo.includes(id))
        : [
            ...world.dropped.filter(id => own(doing.who).includes(id)),
            ...mayRemove(world, doing.who),
          ]
    const lost = gone.filter(id => !may.includes(id) && !all(next.src).includes(id))
    if (lost.length === 0) return next
    return breaks(
      next,
      doing.kind === 'undoing' ? 'an undoing took more' : 'the source lost an edit',
    )
  }

  const goneAfter = ({ gone, src }: World, put: Partial<Tree>): readonly Path[] =>
    PATHS.filter(at => {
      const now = put[at]
      return now === undefined
        ? gone.includes(at)
        : now === '' && (src[at] !== '' || gone.includes(at))
    })

  function respell(world: World, doing: Doing, pair: Respelling, isStopped: boolean): World {
    const [from, to] = [sayPath(pair.from.path), sayPath(pair.to.path)]
    const isMet = world.src[from] !== pair.from.now
    if (isStopped && (world.stops >= plan.stops || isMet)) return world
    if (isMet)
      return { ...world, doing: { ...doing, work: rules.came(doing.work, from, 'elsewhere') } }
    const src = { ...world.src, [from]: '', [to]: world.src[from] }
    const gone = goneAfter(world, { [from]: '', [to]: world.src[from] })
    const work = isStopped ? doing.work : respelled(doing.work, pair)
    return { ...world, src, gone, doing: { ...doing, work } }
  }

  function write(world: World, at: Path, racing: number | null, isStopped: boolean): World {
    const { doing } = world
    if (doing?.at !== 'write') return world
    const [pair] = plan.folds === true ? respellingsIn(doing.work) : []
    if (pair !== undefined && plan.respellsLate !== true)
      return racing === null ? respell(world, doing, pair, isStopped) : world
    const expected = rules.expects(doing.work, at)
    if (expected === null || rules.isBefore(doing.work, at)) return world
    if (isStopped && (world.stops >= plan.stops || world.src[at] !== expected)) return world
    if (racing === null) {
      if (plan.isCompared !== false && world.src[nameIn(world.src, at)] !== expected)
        return { ...world, doing: { ...doing, work: rules.came(doing.work, at, 'elsewhere') } }
      const next = writing(world, doing, at, world.src[at])
      return isStopped
        ? { ...next, leftover: { at, text: world.src[at] } }
        : { ...next, doing: { ...doing, work: rules.came(doing.work, at, null) } }
    }
    const theirs = plan.edits[racing]
    if (theirs === undefined || theirs.by !== 'person') return world
    if (nameIn(world.src, theirs.path) !== at) return world
    if (world.made.includes(theirs.id) || world.races >= plan.races) return world
    if (world.src[at] !== expected) return world
    const next = writing(world, doing, at, world.src[at])
    const put = plus(world.src[at], theirs.id)
    const raced = {
      ...next,
      made: add(world.made, [theirs.id]),
      kept: add(world.kept, [theirs.id]),
      races: world.races + 1,
    }
    return isStopped
      ? { ...raced, leftover: { at, text: put } }
      : { ...raced, doing: { ...doing, work: rules.came(doing.work, at, put) } }
  }

  /** Two people write there, each over what was there, in the instant the system does. */
  function writeWhileTwoDo(world: World, at: Path, isStopped: boolean): World {
    const two = plan.edits.flatMap(({ id, by, path }, index) =>
      by === 'person' && path === at && !world.made.includes(id) ? [{ id, index }] : [],
    )
    const [one, other] = two
    if (one === undefined || other === undefined || world.races + 2 > plan.races) return world
    const also = plus(world.src[at], other.id)
    const next = write(world, at, one.index, isStopped)
    if (next === world || next.doing === null) return world
    const { leftover, doing } = next
    return {
      ...next,
      made: add(next.made, [other.id]),
      kept: add(next.kept, [other.id]),
      races: next.races + 1,
      ...(isStopped
        ? { leftover: leftover && { ...leftover, also } }
        : { doing: { ...doing, work: rules.also(doing.work, at, also) } }),
    }
  }

  function close(world: World): World {
    const { doing } = world
    if (doing?.at !== 'write') return world
    const end = rules.end(doing.work)
    if (end.kind === 'writing') return world
    if (end.kind === 'again') return { ...world, doing: { ...doing, at: 'look', work: end.work } }
    const told = end.rounds.flat().filter(({ after }) => after === null)
    const isTold = (at: Path) => told.some(({ path }) => path === pathOf(at))
    if (world.gone.some(at => world.src[at] === '' && !isTold(at)))
      return breaks(world, 'a name went and that is not on record')
    if (doing.kind === 'undoing' && doing.isGivingBack === true) {
      const { isGivingBack: _done, ...rest } = doing
      return { ...world, doing: { ...rest, at: 'look', work: { ...NO_WORK, rounds: end.rounds } } }
    }
    if (doing.kind === 'undoing') {
      const next = {
        ...world,
        doing: null,
        log: [...world.log, { of: doing.of, rounds: end.rounds }],
      }
      const { of, rounds } = world.log[doing.of]!
      const inSource = all(world.src)
      if (brought(rounds).some(id => agents.has(id) && inSource.includes(id)))
        return breaks(next, 'an undoing left something')
      const isAll = tookOut(rounds).every(id => inSource.includes(id))
      return of === null || isAll
        ? next
        : breaks(next, 'what was brought in again is not all there')
    }
    return {
      ...world,
      doing: null,
      removalLeft:
        world.removalLeft?.in === doing.who && !world.removalLeft.isOut ? null : world.removalLeft,
      log: [...world.log, { of: null, rounds: end.rounds }],
      base: { ...world.base, [doing.who]: doing.into },
      copy: { ...world.copy, [doing.who]: copyAfterLanding('landed', false) },
    }
  }

  function stop(world: World): World {
    const { doing } = world
    if (doing === null || world.stops >= plan.stops) return world
    const { leftover } = world
    const next = { ...world, stops: world.stops + 1, leftover: null }
    if (plan.isRecorded === false || !isRecorded(doing)) return { ...next, doing: null }
    if (doing.at !== 'write') return next
    const { begun = doing.work, work } = doing
    const noted = work.aside.filter(each => !begun.aside.includes(each))
    // Not so in the product: what a person changed after it was written, and before anybody looks again, is told as nobody's.
    const changedSince = work.files.filter(
      ({ came, path, into }) => came === 'written' && text(into) !== world.src[sayPath(path)],
    )
    const isKnown = (at: RelativePath) => noted.some(({ path }) => path === at)
    const since = changedSince.filter(({ path }) => !isKnown(path)).map(({ path }) => path)
    const told = { noted, since, isOne: plan.folds === true }
    const stopped = rules.stopped(begun, world.src, leftover, told, plan.asksFirst)
    return { ...next, doing: { ...doing, work: stopped } }
  }

  function discard(world: World, who: CopyName): World {
    const { doing } = world
    const isIts = doing?.kind === 'landing' && doing.who === who
    if (plan.discards !== true || (isIts && isRecorded(doing))) return world
    const next = moved(world.copy[who], 'discard')
    if (next === null) return world
    const half = plan.forgetsHalf === 'discard' ? { ...world.half, [who]: null } : world.half
    return { ...world, half, copy: { ...world.copy, [who]: next }, doing: isIts ? null : doing }
  }

  function bringBack(world: World, who: CopyName): World {
    const next = moved(world.copy[who], 'bring-back')
    return next === null ? world : { ...world, copy: { ...world.copy, [who]: next } }
  }

  const stands = (world: World): World =>
    plan.standsAtHalf === true ? { ...world, half: { ...world.half, a: null } } : whole(world, 'a')

  function markCopy(world: World): World {
    if (plan.goesBack !== true || world.mark !== null || world.copy.a.kind !== 'open') return world
    const now = plan.standsAtHalf === true ? world : whole(world, 'a')
    return { ...now, mark: { dir: now.dir.a, base: now.base.a } }
  }

  function goBack(before: World, to: 'the mark' | 'where it went back from' = 'the mark'): World {
    const mark = to === 'the mark' ? before.mark : before.wentFrom
    const next = mark === null ? null : moved(before.copy.a, 'go-back')
    if (mark === null || next === null || before.goings >= (plan.goings ?? 1)) return before
    const world = stands(before)
    return {
      ...world,
      goings: plan.goings === undefined ? 0 : world.goings + 1,
      wentFrom: { dir: world.dir.a, base: world.base.a },
      dir: { ...world.dir, a: mark.dir },
      base: plan.baseStays === true ? world.base : { ...world.base, a: mark.base },
      copy: { ...world.copy, a: next },
      safe: add(world.safe, all(world.dir.a)),
    }
  }

  /** Every promise about a state; the empty text when all of them hold. */
  function broken(world: World): string {
    const { src, doing, log } = world
    if (world.broken !== '') return world.broken
    if (doesBreak(src)) return 'the source does not work'
    const recorded = log.flatMap(({ rounds }) => brought(rounds))
    const inSource = all(src)
    const isOnRecord = doing !== null && isRecorded(doing)
    if (!isOnRecord && inSource.some(id => agents.has(id) && !recorded.includes(id)))
      return 'a part is in the source and not on record'
    const taken = tookOut([
      ...log.flatMap(({ of, rounds }) => (of === null ? [] : rounds)),
      ...(doing?.kind === 'undoing' ? rules.rounds(doing.work) : []),
    ])
    if (!isOnRecord && recorded.some(id => ![...inSource, ...taken, ...world.dropped].includes(id)))
      return 'what an undoing took out is not on record'
    const aside = doing === null ? [] : [...asideOf(doing.work), ...(doing.telling ?? [])]
    if (world.kept.some(id => ![...inSource, ...aside, ...world.safe].includes(id)))
      return 'what was set aside is forgotten'
    const found = [...inSource, ...world.dropped, ...world.safe, ...recorded]
    for (const { id, by } of plan.edits)
      if (by !== 'person' && world.made.includes(id))
        if (![...all(world.dir[by]), ...found].includes(id)) return 'an edit of a copy vanished'
    const coming = doing === null ? [] : all(doing.into)
    for (const who of ['a', 'b'] as const)
      for (const id of all(world.base[who]))
        if (
          agents.has(id) &&
          ![...inSource, ...world.undone, ...coming, ...world.dropped].includes(id)
        )
          return 'a base holds what never came to the source'
    return ''
  }

  return {
    edit,
    write: (world: World, at: Path, how: 'alone' | 'and stop'): World => {
      const written = write(world, at, null, how === 'and stop')
      return how === 'and stop' && written !== world ? stop(written) : written
    },
    writeWhilePersonDoes: (
      world: World,
      index: number,
      how: 'alone' | 'and stop' = 'alone',
    ): World => {
      const at = plan.edits[index]?.path
      if (at === undefined) return world
      const there = nameIn(world.src, at)
      const written = write(world, there, index, how === 'and stop')
      return how === 'and stop' && written !== world ? stop(written) : written
    },
    writeWhileTwoDo: (world: World, at: Path, how: 'alone' | 'and stop'): World => {
      const written = writeWhileTwoDo(world, at, how === 'and stop')
      return how === 'and stop' && written !== world ? stop(written) : written
    },
    inCopy: (world: World, who: CopyName, act: InCopy): World => {
      const does = {
        'take in early': takeInEarly,
        rename,
        remove,
        finish,
        begin,
        rework,
        discard,
        'bring back': bringBack,
      } satisfies Readonly<Record<InCopy, unknown>>
      return does[act](world, who)
    },
    inSource: (world: World, act: InSource): World => {
      if (act === 'settle') return settle(world)
      if (act === 'is gone') return isGone(world)
      if (act === 'cannot go on') return cannotGoOn(world)
      if (act === 'bring p' || act === 'bring q') return bring(world, act === 'bring p' ? 'p' : 'q')
      if (act === 'close') return close(world)
      return act === 'stop' ? stop(world) : stopWaiting(world)
    },
    undo,
    markCopy,
    goBack,
    broken,
  }
}

/** For a broken variant: all rounds as if they were one. */
export function squeezed(end: RoundEnd): RoundEnd {
  if (end.kind !== 'done') return end
  const files = new Map<RelativePath, LandedFile>()
  for (const file of end.rounds.flat())
    files.set(file.path, { ...file, before: (files.get(file.path) ?? file).before })
  return { ...end, rounds: [[...files.values()]] }
}
