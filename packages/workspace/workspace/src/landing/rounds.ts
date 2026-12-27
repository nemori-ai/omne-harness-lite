import {
  foldedPath,
  roundsOf,
  type CheckpointId,
  type FileAhead,
  type FileState,
  type LandedFile,
  type LandingRound,
  type LandingWork,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { kept } from '../copies/trouble.ts'
import type { RoundCheckpoints, WorkInHand } from '../copy-txn.ts'
import type { Landing } from './dependencies.ts'
import { between, stateOf, type FileBetween } from './trees.ts'

export type Trees = Pick<Landing, 'checkpoints' | 'line'>
type States = ReadonlyMap<RelativePath, FileState>

const asState = (path: RelativePath, state: FileState) => ({ path, kind: 'state' as const, state })

export async function composed(
  { checkpoints, line }: Trees,
  into: CheckpointId,
  files: States,
): Promise<CheckpointId> {
  if (files.size === 0) return into
  const all = [...files].map(([path, state]) => asState(path, state))
  return kept(await checkpoints.compose({ into, files: all, line })).checkpoint
}

const isBelow = (path: string, directory: string) => path.startsWith(`${directory}/`)

/** The same, but none that would take the place of a file nobody said to take away: one where that one has a directory, or in it. */
export async function placed(
  trees: Trees,
  into: CheckpointId,
  files: States,
): Promise<Readonly<{ checkpoint: CheckpointId; left: ReadonlySet<RelativePath> }>> {
  const checkpoint = await composed(trees, into, files)
  const lost = (await between(trees.checkpoints, into, checkpoint))
    .filter(({ path, to }) => to === null && !files.has(path))
    .map(({ path }) => path)
  const left = new Set(
    [...files.keys()].filter(path =>
      lost.some(other => isBelow(other, path) || isBelow(path, other)),
    ),
  )
  if (left.size === 0) return { checkpoint, left }
  const rest = new Map([...files].filter(([path]) => !left.has(path)))
  return { checkpoint: await composed(trees, into, rest), left }
}

/** Only what differs is ever told, so a file is told of beside a checkpoint that has none of them. */
export async function statesIn(
  trees: Trees,
  checkpoint: CheckpointId,
  paths: readonly RelativePath[],
): Promise<States> {
  if (paths.length === 0) return new Map()
  const without = await composed(trees, checkpoint, new Map(paths.map(path => [path, null])))
  const there = await between(trees.checkpoints, without, checkpoint)
  const found = new Map(there.map(({ path, to }) => [path, stateOf(to)]))
  return new Map(paths.map(path => [path, found.get(path) ?? null]))
}

export type RoundAhead = Readonly<{
  files: ReadonlyMap<RelativePath, FileBetween>
  ahead: readonly FileAhead[]
  earlier: readonly LandingRound[]
}>

/** Where it only got another name so far, it has what it had under the first one. */
export function asItIs(
  files: RoundAhead['files'],
  { files: written }: LandingWork,
  path: RelativePath,
): FileBetween {
  const file = files.get(path)!
  const now = written.find(each => each.path === path)?.now ?? null
  if (file.from !== null || now === null) return file
  const isFirst = (each: FileBetween) =>
    foldedPath(each.path) === foldedPath(path) && stateOf(each.from) === now
  return { ...file, from: [...files.values()].find(isFirst)?.from ?? null }
}

const landedIn = async ({ checkpoints }: Trees, { before, after }: RoundCheckpoints) =>
  (await between(checkpoints, before, after)).map(({ path, from, to }): LandedFile => ({
    path,
    before: stateOf(from),
    after: stateOf(to),
  }))

export async function roundAhead(trees: Trees, work: WorkInHand): Promise<RoundAhead> {
  const { checkpoints } = trees
  const all = await between(checkpoints, work.seen, work.into)
  const files = new Map(all.map(file => [file.path, file]))
  const byPeople = await between(checkpoints, work.seen, work.people)
  const people = new Map(byPeople.map(({ path, to }) => [path, stateOf(to)]))
  // What was put aside is looked for in the file again, though this round writes nothing there.
  const still = work.aside.map(({ path }) => path).filter(path => !files.has(path))
  const standing = await statesIn(trees, work.into, still)
  const ahead = [
    ...all.map(({ path, from, to }) => ({ path, now: stateOf(from), into: stateOf(to) })),
    ...[...standing].map(([path, state]) => ({ path, now: state, into: state })),
  ]
  return {
    files,
    ahead: ahead.map(file => ({
      ...file,
      people: people.has(file.path) ? people.get(file.path)! : file.now,
    })),
    earlier: await Promise.all(work.rounds.map(round => landedIn(trees, round))),
  }
}

/** The rounds as they are kept: a checkpoint before, and that one with what was written. */
export async function roundsKept(
  trees: Trees,
  { rounds, people }: WorkInHand,
  earlier: readonly LandingRound[],
  now: LandingWork,
): Promise<readonly RoundCheckpoints[]> {
  const found: RoundCheckpoints[] = []
  for (const [at, round] of [...now.rounds, roundsOf({ ...now, rounds: [] }).flat()].entries()) {
    if (round.length === 0) continue
    const known = rounds[at]
    if (known !== undefined && round.length === earlier[at]?.length) {
      found.push(known)
      continue
    }
    const before = known?.before ?? people
    const after = new Map(round.map(file => [file.path, file.after]))
    found.push({ before, after: await composed(trees, before, after) })
  }
  return found
}
