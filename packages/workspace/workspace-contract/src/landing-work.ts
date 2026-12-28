import { foldedPath, type RelativePath } from './files.ts'
import type { Toward } from './landed-service.ts'

type NoFile = null
type NameOfContent = string
export type FileState = NameOfContent | NoFile

export type FileAhead = Readonly<{
  path: RelativePath
  now: FileState
  people: FileState
  into: FileState
}>

export type FileWritten = 'left' | 'written' | 'elsewhere'

export type FileToWrite = FileAhead & Readonly<{ came: FileWritten; peopleHadBefore?: FileState }>

const isWritten = ({ came }: FileToWrite): boolean => came === 'written'

/** What another wrote in the instant the system wrote the same file. They had `written.now` before them, not what the system wrote. */
export type SetAside = Readonly<{ path: RelativePath; theirs: string; written: FileAhead }>

export type LandedFile = Readonly<{ path: RelativePath; before: FileState; after: FileState }>
export type LandingRound = readonly LandedFile[]

export type LandingWork = Readonly<{
  files: readonly FileToWrite[]
  aside: readonly SetAside[]
  rounds: readonly LandingRound[]
}>

export const NO_WORK: LandingWork = { files: [], aside: [], rounds: [] }

export type FileMergeAsked = Readonly<{ base: FileState; right: FileState }>

/** What people have in a file of which something was set aside: these are merged into `from`, one after another. `now` is what the file holds now. */
export const peopleHave = (
  { theirs, written }: SetAside,
  now: FileState,
): Readonly<{ from: FileState; merges: readonly FileMergeAsked[] }> => ({
  from: written.people,
  merges: [
    { base: written.now, right: theirs },
    { base: written.into, right: now },
  ],
})

const without = <T extends Readonly<{ path: RelativePath }>>(
  all: readonly T[],
  path: RelativePath,
): readonly T[] => all.filter(each => each.path !== path)

/** What was set aside is in the file again, below this landing: the writing it was displaced by counts no more. */
function foldedIn(work: LandingWork, path: RelativePath): LandingWork {
  if (!work.aside.some(each => each.path === path)) return work
  const last = work.rounds.findLastIndex(round => round.some(each => each.path === path))
  return {
    ...work,
    aside: without(work.aside, path),
    rounds: work.rounds.map((round, at) => (at === last ? without(round, path) : round)),
  }
}

type Ahead = Pick<FileAhead, 'path' | 'now' | 'into'>
const comes = ({ now, into }: Ahead) => now === null && into !== null
const goes = ({ into }: Ahead) => into === null

function hasNoPlaceBeside(those: readonly Ahead[]): (file: Ahead) => boolean {
  const above = (path: string) =>
    path.split('/').map((_, at, all) => all.slice(0, at + 1).join('/'))
  const names = new Set(those.map(({ path }) => foldedPath(path)))
  const directories = new Set([...names].flatMap(above))
  return ({ path }) => {
    const name = foldedPath(path)
    return !names.has(name) && (directories.has(name) || above(name).some(each => names.has(each)))
  }
}

export type Respelling<T = FileToWrite> = Readonly<{ from: T; to: T }>

export function respellingsAmong<T extends Ahead>(files: readonly T[]): readonly Respelling<T>[] {
  const coming = new Map(files.filter(comes).map(file => [foldedPath(file.path), file]))
  return files.filter(goes).flatMap(from => {
    const to = coming.get(foldedPath(from.path))
    return to === undefined || from.now === null ? [] : [{ from, to }]
  })
}

export const respellingsIn = ({ files }: LandingWork): readonly Respelling[] =>
  respellingsAmong(files.filter(({ came }) => came === 'left'))

export function respelled(work: LandingWork, { from, to }: Respelling): LandingWork {
  const files = work.files.map(file =>
    file === to ? { ...file, now: from.now, peopleHadBefore: from.people } : file,
  )
  const moved = fileCame({ ...work, files }, from.path, { kind: 'written', theirs: null })
  return from.now === to.into ? fileCame(moved, to.path, { kind: 'written', theirs: null }) : moved
}

/** What goes from one file to another is in both before it is in one, wherever the writing stops: so all that can be is written before anything is taken away, and nothing is while some of it could not be. */
export function inWritingOrder<T extends Ahead>(all: readonly T[]): readonly T[] {
  const [going, coming] = [all.filter(goes), all.filter(comes)]
  const [waits, makesRoom] = [hasNoPlaceBeside(going), hasNoPlaceBeside(coming)]
  return [
    ...coming.filter(file => !waits(file)),
    ...all.filter(file => !goes(file) && !comes(file)),
    ...going.filter(makesRoom),
    ...coming.filter(waits),
    ...going.filter(file => !makesRoom(file)),
  ]
}

export function startRound(work: LandingWork, ahead: readonly FileAhead[]): LandingWork {
  const isAside = ({ path }: FileAhead) => work.aside.some(each => each.path === path)
  const files = inWritingOrder(ahead)
    .filter(file => file.now !== file.into || isAside(file))
    .map((file): FileToWrite => ({ ...file, came: file.now === file.into ? 'written' : 'left' }))
  return files
    .filter(isWritten)
    .reduce<LandingWork>((sofar, { path }) => foldedIn(sofar, path), { ...work, files })
}

export type FileWriteCame =
  | Readonly<{ kind: 'written'; theirs: string | null }>
  | Readonly<{ kind: 'elsewhere' }>

export function fileCame(
  work: LandingWork,
  path: RelativePath,
  answer: FileWriteCame,
): LandingWork {
  const file = work.files.find(each => each.path === path)
  if (file?.came !== 'left') return work
  const { came: _left, peopleHadBefore = file.people, ...ahead } = file
  const written: FileAhead = { ...ahead, people: peopleHadBefore }
  const isMet = answer.kind === 'elsewhere' || answer.theirs !== null
  const isMissed = isMet && file.into !== null
  const makesRoom = isMissed ? hasNoPlaceBeside(work.files.filter(comes)) : null
  const waits = (each: FileToWrite) =>
    makesRoom !== null && each.came === 'left' && goes(each) && !makesRoom(each)
  const noted: LandingWork = {
    ...work,
    files: work.files.map(each =>
      each === file
        ? { ...each, came: answer.kind }
        : waits(each)
          ? { ...each, came: 'elsewhere' }
          : each,
    ),
  }
  if (answer.kind === 'elsewhere') return noted
  const folded = foldedIn(noted, path)
  return answer.theirs === null
    ? folded
    : { ...folded, aside: [...folded.aside, { path, theirs: answer.theirs, written }] }
}

export function alsoAside(work: LandingWork, path: RelativePath, theirs: string): LandingWork {
  const file = work.files.find(each => each.path === path)
  if (file === undefined || file.came === 'left') return work
  const { came, peopleHadBefore = file.people, ...ahead } = file
  const last = work.rounds.flat().findLast(each => each.path === path)
  const written: FileAhead =
    came === 'written'
      ? { ...ahead, people: peopleHadBefore }
      : {
          path,
          now: ahead.into,
          people: last === undefined ? ahead.people : last.before,
          into: last === undefined ? ahead.now : last.after,
        }
  return { ...work, aside: [...work.aside, { path, theirs, written }] }
}

export function namesKnownAfterStop(
  work: LandingWork,
  holds: (path: RelativePath) => FileState,
): LandingWork {
  const given = respellingsIn(work).find(
    ({ from, to }) => holds(from.path) === null && holds(to.path) !== null,
  )
  return given === undefined ? work : namesKnownAfterStop(respelled(work, given), holds)
}

/** After a stop nobody knows how far the writing came: what each file holds now tells it. A third content is never guessed at. */
export const lookedAfterStop = (
  work: LandingWork,
  holds: (path: RelativePath) => FileState,
): LandingWork => {
  const isThere = ({ path, into }: FileToWrite) => holds(path) === into
  const isOther = (file: FileToWrite) => !isThere(file) && holds(file.path) !== file.now
  const written = work.files
    .filter(isThere)
    .reduce((sofar, { path }) => fileCame(sofar, path, { kind: 'written', theirs: null }), work)
  return work.files
    .filter(isOther)
    .reduce((sofar, { path }) => fileCame(sofar, path, { kind: 'elsewhere' }), written)
}

export const hasWritten = ({ rounds, files }: LandingWork): boolean =>
  files.some(isWritten) || rounds.some(round => round.length > 0)

const hasOtherSpelling = ({ peopleHadBefore }: FileToWrite) => peopleHadBefore !== undefined

export function roundsOf({ rounds, files }: LandingWork): readonly LandingRound[] {
  const written = files
    .filter(file => isWritten(file) || hasOtherSpelling(file))
    .map((file): LandedFile => {
      const { path, people, now, into } = file
      return { path, before: people, after: isWritten(file) ? into : now }
    })
  return [...rounds, written].filter(round => round.length > 0)
}

export type RoundEnd =
  | Readonly<{ kind: 'writing' }>
  | Readonly<{ kind: 'again'; work: LandingWork }>
  | Readonly<{ kind: 'done'; rounds: readonly LandingRound[] }>

export function endOfRound(work: LandingWork): RoundEnd {
  if (work.files.some(({ came }) => came === 'left')) return { kind: 'writing' }
  const rounds = roundsOf(work)
  return work.aside.length === 0 && work.files.every(isWritten)
    ? { kind: 'done', rounds }
    : { kind: 'again', work: { files: [], aside: work.aside, rounds } }
}

type Round<T> = Readonly<{ before: T; after: T }>

export const undoingOf = <T>(
  rounds: readonly Round<T>[],
): readonly Readonly<{ base: T; toward: T }>[] =>
  rounds.toReversed().map(({ before, after }) => ({ base: after, toward: before }))

/** What is to be taken out of the source for that, as if it had come by these rounds. Where the last to move it wrote nothing, for it was so by then, it is what the landing itself wrote. */
export function roundsToTake<T>(
  landed: readonly Round<T>[],
  latest: readonly Round<T>[],
  toward: Toward,
): readonly Round<T>[] {
  if (latest.length > 0) return latest
  return toward === 'out'
    ? landed
    : landed.toReversed().map(({ before, after }) => ({ before: after, after: before }))
}
