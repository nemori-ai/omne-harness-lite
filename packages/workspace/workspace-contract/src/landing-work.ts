import type { RelativePath } from './files.ts'
import type { Toward } from './landed-service.ts'

/** What a place in a directory holds, as the store of the copies names it; null: no file. */
export type FileState = string | null

/** One file as the source was looked at (`now`) and as it is to become (`into`). `people` is what it would hold without this landing. */
export type FileAhead = Readonly<{
  path: RelativePath
  now: FileState
  people: FileState
  into: FileState
}>

export type FileWritten = 'left' | 'written' | 'elsewhere'

export type FileToWrite = FileAhead & Readonly<{ came: FileWritten }>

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

export function startRound(work: LandingWork, ahead: readonly FileAhead[]): LandingWork {
  const isAside = ({ path }: FileAhead) => work.aside.some(each => each.path === path)
  const files = ahead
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
  const { came: _left, ...written } = file
  const noted: LandingWork = {
    ...work,
    files: work.files.map(each => (each === file ? { ...each, came: answer.kind } : each)),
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
  const { came, ...ahead } = file
  const last = work.rounds.flat().findLast(each => each.path === path)
  const written: FileAhead =
    came === 'written'
      ? ahead
      : {
          path,
          now: ahead.into,
          people: last === undefined ? ahead.people : last.before,
          into: last === undefined ? ahead.now : last.after,
        }
  return { ...work, aside: [...work.aside, { path, theirs, written }] }
}

/** After a stop nobody knows how far the writing came: what each file holds now tells it. A third content is never guessed at. */
export const lookedAfterStop = (
  work: LandingWork,
  holds: (path: RelativePath) => FileState,
): LandingWork =>
  work.files.reduce((sofar, { path, now, into, came }) => {
    if (came !== 'left') return sofar
    const present = holds(path)
    if (present === into) return fileCame(sofar, path, { kind: 'written', theirs: null })
    return present === now ? sofar : fileCame(sofar, path, { kind: 'elsewhere' })
  }, work)

export const hasWritten = ({ rounds, files }: LandingWork): boolean =>
  files.some(isWritten) || rounds.some(round => round.length > 0)

export function roundsOf({ rounds, files }: LandingWork): readonly LandingRound[] {
  const written = files
    .filter(isWritten)
    .map(({ path, people, into }): LandedFile => ({ path, before: people, after: into }))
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

/** What is merged into what is there now, one after the other: from the last round to the first, each as if it went back from what it wrote to what was there. */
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
