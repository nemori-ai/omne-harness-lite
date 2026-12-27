import {
  because,
  PERSON,
  roundsToTake,
  type CheckpointId,
  type FileClash,
  type FilesNamed,
  type InstanceId,
  type LandingStep,
  type LandingStop,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { lineOf } from '../copies/dependencies.ts'
import type { Place, Places } from '../copies/places.ts'
import { Hindered, kept, readIn } from '../copies/trouble.ts'
import type { AsideKept, LandingRecord, Tangle, UndoAsk, WorkInHand } from '../copy-txn.ts'
import type { UndoingEnd } from '../transactions/undoing.ts'
import type { Commits } from './commits.ts'
import { recordSide, Stop, type LandingDeps, type Placing } from './dependencies.ts'
import { expectBranch, expectWritable, stopForBranch } from './expecting.ts'
import { peopleIn } from './people-files.ts'
import { asideSince } from './put-aside.ts'
import type { Remembered } from './remembered.ts'
import { landedBy, named } from './rework.ts'
import type { createRoundWriting } from './rounds-written.ts'
import { composed, statesIn } from './rounds.ts'
import { takenOut } from './taken-out.ts'
import { leftOf } from './what-is-left.ts'
import { between, type FileBetween } from './trees.ts'

const MORE: LandingStep = { kind: 'more' }
const MOST_ROUNDS = 20
const PLACES_TOLD = 30

type Undoing = Placing & Readonly<{ ask: UndoAsk; root: LandingRecord; rounds: Rounds }>
type Rounds = LandingRecord['rounds']
type Placed = Undoing & Readonly<{ source: Place }>
type Entangled = Pick<Tangle, 'with' | 'places' | 'seen'>

async function entangledAt(
  store: LandingDeps['store'],
  { checkpoints, root, ask }: Undoing,
  people: CheckpointId,
  clashes: readonly FileClash[],
  apart: readonly AsideKept[],
): Promise<Entangled> {
  const told = clashes.slice(0, PLACES_TOLD)
  const paths = told.map(({ path }) => path)
  const { source } = root
  const landed = await landedBy(store, checkpoints, { source, tenant: ask.tenant }, people, paths)
  // Held for as long as the record is: what is done by hand is seen beside it.
  kept(await checkpoints.hold(lineOf.landed(ask.root), [people]))
  return {
    seen: people,
    with: landed.filter(each => each.kind !== 'named' || each.landing !== ask.root),
    places: [
      ...told.map(({ path, lines }) => ({
        path,
        lines: (lines ?? []).map(({ left }) => left.start + 1),
        putAside: null,
      })),
      ...apart.map(({ path, kept: putAside }) => ({ path, lines: [], putAside })),
    ],
  }
}

async function record(
  deps: LandingDeps,
  commits: Commits,
  undoing: Placed,
  sides: Readonly<{ from: CheckpointId; people: CheckpointId; into: CheckpointId }>,
  files: readonly FileBetween[],
  isGivingBack = false,
): Promise<WorkInHand> {
  const { work: before, source, landing, at } = undoing
  const paths = files.map(({ path }) => path)
  const { by } = undoing.ask
  const tenant = source.root.tenant
  // A person may by what they are in the workspace, which was asked when they did. An agent may write here what it might by itself.
  const may = async (paths: readonly RelativePath[]) =>
    by === null || isGivingBack
      ? ({ kind: 'allowed' } as const)
      : deps.permits.mayWrite({ tenant, line: by, source: source.at, paths })
  await expectWritable(deps, undoing, { seen: sides.from, into: sides.into }, files, may)
  const recordedAtMs = before?.recordedAtMs ?? deps.now()
  const aside = await asideSince(deps.contents, source.root, paths, recordedAtMs)
  const work: WorkInHand = {
    source: at,
    landing,
    at: 'writing',
    seen: sides.from,
    people: sides.people,
    into: sides.into,
    aside: before?.aside ?? [],
    lookedAt: before?.lookedAt ?? aside.map(({ id }) => id),
    rounds: before?.rounds ?? [],
    hasWritten: before?.hasWritten ?? false,
    ...(isGivingBack && { isGivingBack }),
    baseIfStopped: null,
    files: named(paths),
    checked: { kind: 'no-check' },
    recordedAtMs,
  }
  await commits.recordUndoing(work)
  return work
}

/** A file that was given back in between is as it was, so it is none of them. */
async function filesMoved({ checkpoints, work }: Undoing): Promise<ReadonlySet<RelativePath>> {
  const paths = new Set<RelativePath>()
  for (const { before, after } of work?.rounds ?? [])
    (await between(checkpoints, before, after)).forEach(({ path }) => paths.add(path))
  return paths
}

async function notThere(
  { checkpoints, line, ask, root }: Undoing,
  people: CheckpointId,
  moved: ReadonlySet<RelativePath>,
): Promise<Readonly<{ notThere?: FilesNamed }>> {
  if (ask.toward !== 'out') return {}
  const made = new Set<RelativePath>()
  for (const { before, after } of root.rounds)
    for (const { path, from, to } of await between(checkpoints, before, after))
      if (to === null) made.delete(path)
      else if (from === null) made.add(path)
  const states = await statesIn({ checkpoints, line }, people, [...made])
  const gone = [...made].filter(path => states.get(path) === null && !moved.has(path))
  return gone.length === 0 ? {} : { notThere: named(gone) }
}

/** Takes out of a source what one landing brought, or what taking one out took: from its last round back to the first, each merged into what is there now. So only what it brought goes, and all others wrote stays. */
export function createUndoing(
  deps: LandingDeps,
  places: Places,
  commits: Commits,
  remembered: Remembered,
  { write, see }: ReturnType<typeof createRoundWriting>,
) {
  const { store, now } = deps

  async function placeOf({ ask, at, root }: Undoing): Promise<Place> {
    const found = await places.find(ask.tenant, root.workspace, at)
    if (found.kind === 'place') return found.place
    throw new Stop(found.kind === 'gone' ? { ...found, kind: 'source-gone' } : found)
  }

  /** Of what cannot be taken out, somebody wrote a part in the instant it was: the source has that again first. Null: it has. */
  async function givenBack(
    undoing: Placed,
    from: CheckpointId,
    people: CheckpointId,
    apart: readonly AsideKept[],
  ): Promise<WorkInHand | null> {
    const aside = (undoing.work?.aside ?? []).filter(each => !apart.includes(each))
    const paths = aside.map(({ path }) => path)
    const into = await composed(undoing, from, await statesIn(undoing, people, paths))
    const files = await between(undoing.checkpoints, from, into)
    if (files.length === 0) return null
    const given = await record(deps, commits, undoing, { from, people, into }, files, true)
    remembered.begin(given)
    return given
  }

  async function writeOn(undoing: Placed & { work: WorkInHand }, signal?: AbortSignal) {
    const isFresh = remembered.wasBegunHere(undoing.work) && (await stopForBranch(undoing)) === null
    const { work, end } = await write(undoing, isFresh, signal)
    const after = { ...undoing, work }
    if (end === 'done' && work.isGivingBack !== true) return finish(after, { kind: 'moved' })
    if (end !== 'again' && end !== 'done') return finish(after, { kind: 'stopped', stop: end })
    if ((remembered.of(undoing.landing).rounds += 1) < MOST_ROUNDS) return MORE
    return finish(after, { kind: 'stopped', stop: { kind: 'source-keeps-changing' } })
  }

  async function finish(
    undoing: Undoing,
    end: UndoingEnd,
    people = undoing.work?.people ?? null,
  ): Promise<LandingStep> {
    const moved = await filesMoved(undoing)
    const left =
      end.kind === 'moved' && people !== null ? await notThere(undoing, people, moved) : {}
    await commits.endUndoing(undoing, { ...end, ...left }, named([...moved]))
    return MORE
  }

  async function goOn(undoing: Undoing, signal?: AbortSignal): Promise<LandingStep> {
    const placed = { ...undoing, source: await placeOf(undoing) }
    const { work, checkpoints, line, source } = placed
    if (work?.at === 'writing') return writeOn({ ...placed, work }, signal)
    await expectBranch(placed)
    const beside = undoing.rounds.at(-1)?.after
    const { checkpoint: from } = kept(await recordSide(placed, source, line, beside))
    const { checkpoint: people, apart } = await peopleIn(placed, from, work?.aside ?? [])
    const { into, clashes } = await takenOut(undoing, people, undoing.rounds)
    if (clashes.length + apart.length > 0) {
      if (await isOutByHand(undoing, people)) return finish(undoing, { kind: 'moved' }, people)
      const given = await givenBack(placed, from, people, apart)
      if (given !== null) return writeOn({ ...placed, work: given }, signal)
      const tangle = await entangledAt(store, undoing, people, clashes, apart)
      return finish(undoing, { kind: 'entangled', ...tangle })
    }
    const files = await between(checkpoints, from, into)
    if (files.length === 0) return finish(undoing, { kind: 'moved' }, people)
    const begun = await record(deps, commits, placed, { from, people, into }, files)
    remembered.begin(begun)
    return writeOn({ ...placed, work: begun }, signal)
  }

  /** It was, and was seen to be: only where an agent said so once is this asked, for otherwise what clashes is for one to look at. */
  async function isOutByHand(undoing: Undoing, now: CheckpointId): Promise<boolean> {
    const { root, rounds } = undoing
    if (root.tangle?.sorting.kind !== 'sorted') return false
    return (await leftOf(undoing, rounds, now, root.tangle.seen)).length === 0
  }

  /** Where nobody can see how far it came, all of it counts as written, for a part may be. */
  async function unseen(undoing: Undoing, work: WorkInHand): Promise<WorkInHand> {
    const round = { before: work.people, after: work.into }
    kept(
      await undoing.checkpoints.hold(lineOf.landed(undoing.landing), [round.before, round.after]),
    )
    const rounds = [...work.rounds, round]
    const came = { at: 'between', rounds, hasWritten: true, isUnseen: true } as const
    return commits.noteWork(undoing, work, came)
  }

  /** How far the writing came is looked at first, so that nothing half done is untold. */
  async function stopWhereItIs(undoing: Undoing, stop: LandingStop): Promise<LandingStep> {
    const { work } = undoing
    if (work?.at !== 'writing') return finish(undoing, { kind: 'stopped', stop })
    try {
      const seen = await see({ ...undoing, source: await placeOf(undoing), work })
      const end = seen.isDone ? ({ kind: 'moved' } as const) : ({ kind: 'stopped', stop } as const)
      return await finish({ ...undoing, work: seen.work }, end)
    } catch (error) {
      deps.diagnose(`how far ${undoing.landing} came is not known: ${String(error)}`)
      const counted = await unseen(undoing, work)
      return finish({ ...undoing, work: counted }, { kind: 'stopped', stop })
    }
  }

  async function instead(undoing: Undoing, error: unknown): Promise<LandingStep> {
    if (error instanceof Stop) return stopWhereItIs(undoing, error.stop)
    const reason = error instanceof Error ? error.message : String(error)
    if (error instanceof Hindered && error.is === 'never')
      return stopWhereItIs(undoing, { kind: 'unsupported', reason })
    const counted = remembered.of(undoing.landing)
    counted.awaySinceMs ??= now()
    if (now() - counted.awaySinceMs < undoing.ask.awayMs) return { kind: 'hindered', reason }
    return stopWhereItIs(undoing, { kind: 'source-away', reason })
  }

  return async (
    at: InstanceId,
    ask: UndoAsk,
    work: WorkInHand | null,
    signal?: AbortSignal,
  ): Promise<LandingStep> => {
    const [of, root] = [await store.landing(ask.of), await store.landing(ask.root)].map(readIn)
    const rounds = of && root ? roundsToTake(root.rounds, of.rounds, ask.toward) : []
    if (!of || !root || of.isLetGo === true || (rounds.length === 0 && root.isLetGo === true)) {
      const stop: LandingStop = { kind: 'unsupported', reason: because('kept-no-more') }
      const end = { kind: 'stopped', stop } as const
      await commits.endUndoing({ at, landing: ask.landing }, end, named([]))
      return MORE
    }
    const undoing: Undoing = {
      ask,
      root,
      rounds,
      work,
      landing: ask.landing,
      at,
      by: ask.by === null ? PERSON : { reference: ask.by, name: root.name },
      branch: root.branch,
      checkpoints: deps.copies.checkpointsOf(root.workspace),
      line: lineOf.landing(ask.landing),
    }
    try {
      const step = await goOn(undoing, signal)
      remembered.of(ask.landing).awaySinceMs = null
      return step
    } catch (error) {
      return instead(undoing, error)
    }
  }
}
