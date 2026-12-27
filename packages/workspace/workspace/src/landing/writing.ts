import {
  alsoAside,
  fileCame,
  foldedPath,
  lookedAfterStop,
  respelled,
  respellingsIn,
  startRound,
  type CheckpointId,
  type FileState,
  type FileWriteCame,
  type LandingStop,
  type LandingWork,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { Hindered, kept } from '../copies/trouble.ts'
import type { AsideKept, WorkInHand } from '../copy-txn.ts'
import type { Place } from '../copies/places.ts'
import { recordSide, type LandingDeps, type Placing } from './dependencies.ts'
import { fileWriterIn, type FileCame } from './file-writing.ts'
import { respellDirectories, respellFiles } from './respelling.ts'
import { asideSince, theirsAside } from './put-aside.ts'
import { asItIs, composed, placed, statesIn, type RoundAhead, type Trees } from './rounds.ts'
import { between, eachContent, stateOf, type FileBetween } from './trees.ts'

export type Writing = Placing & Readonly<{ source: Place; work: WorkInHand; isUndoing?: true }>
type AsideNoted = Pick<WorkInHand, 'aside' | 'lookedAt'>
export type RoundDone = AsideNoted & Readonly<{ work: LandingWork; stop: LandingStop | null }>

const asideKey = (path: RelativePath, theirs: string) => `${theirs} ${path}`

/** One round: each file on the condition that it is as it was seen. */
export function createRound(
  { contents }: Pick<LandingDeps, 'contents'>,
  writing: Writing,
  { files, ahead, earlier }: RoundAhead,
  note: (noted: AsideNoted) => Promise<void>,
) {
  const { checkpoints, source, work, line } = writing
  const write = fileWriterIn(contents, source.root)
  const keptAs = new Map(work.aside.map(each => [asideKey(each.path, each.theirs), each.kept]))
  const lookedAt = new Set(work.lookedAt)
  let doing: LandingWork = startRound({ files: [], aside: work.aside, rounds: earlier }, ahead)
  let stop: LandingStop | null = null

  const asideNow = (): AsideNoted => ({
    aside: doing.aside.map(each => ({
      ...each,
      kept: keptAs.get(asideKey(each.path, each.theirs))!,
    })),
    lookedAt: [...lookedAt],
  })
  const leftNow = () => doing.files.filter(({ came }) => came === 'left')
  const fileAt = (path: RelativePath) => asItIs(files, doing, path)

  async function theirsAmong(path: RelativePath, ids: readonly string[]): Promise<Set<string>> {
    const found = new Set<string>()
    for (const id of ids) {
      const aside = { file: fileAt(path), id }
      const state = await theirsAside(contents, writing, source.root, work.seen, aside)
      if (state === null) continue
      found.add(state)
      keptAs.set(asideKey(path, state), id)
    }
    ids.forEach(id => lookedAt.add(id))
    return found
  }

  /** Nothing else tells after a stop that it is there, so it is on record before anything else is written. */
  async function noteAside(
    path: RelativePath,
    theirs: ReadonlySet<string>,
    kind: FileWriteCame['kind'],
  ): Promise<void> {
    const others = [...theirs]
    doing = fileCame(
      doing,
      path,
      kind === 'written' ? { kind, theirs: others.shift() ?? null } : { kind },
    )
    for (const other of others) doing = alsoAside(doing, path, other)
    if (theirs.size > 0) await note(asideNow())
  }

  const cameOver = async (
    path: RelativePath,
    { overwritten }: Readonly<{ overwritten: string | null }>,
    kind: FileWriteCame['kind'],
  ) => noteAside(path, await theirsAmong(path, overwritten === null ? [] : [overwritten]), kind)

  async function came(path: RelativePath, answer: FileCame): Promise<void> {
    switch (answer.kind) {
      case 'written':
      case 'elsewhere':
        return cameOver(path, answer, answer.kind)
      case 'cannot':
        stop = { kind: 'cannot-write', files: [{ path, why: answer.why }], count: 1 }
        return
      case 'no-room':
        stop = { kind: 'no-room', missingBytes: null }
        return
      case 'gone':
        stop = { kind: 'source-gone', reason: 'replaced' }
        return
      case 'away':
        throw new Hindered('now', answer.reason)
      case 'unknown':
        if (answer.overwritten !== null) await cameOver(path, answer, 'written')
        throw new Hindered('now', `whether ${path} was written is not known`)
    }
  }

  /** Whoever stopped may have put it aside and told nobody. */
  async function asideUntold(paths: readonly RelativePath[]): Promise<void> {
    const aside = await asideSince(contents, source.root, paths, work.recordedAtMs)
    for (const path of paths) {
      const ids = aside.flatMap(each => (each.path === path ? each.id : []))
      const untold = ids.filter(id => !lookedAt.has(id))
      const theirs = await theirsAmong(path, untold)
      if (theirs.size > 0) await noteAside(path, theirs, 'written')
    }
  }

  return {
    /** After a stop: what each file holds tells how far it came. */
    async goOn(untold?: (error: unknown) => void): Promise<void> {
      const pairs = respellingsIn(doing)
      const isRespelled = ({ path, written: by }: AsideKept) =>
        pairs.some(({ from, to }) => to.path === path && from.now === by.now)
      const known = work.aside.filter(each => {
        const { from = null, to = null } = files.get(each.path) ?? {}
        const isSeen = each.written.now === stateOf(from) || isRespelled(each)
        return files.has(each.path) && isSeen && each.written.into === stateOf(to)
      })
      const earlierAside = work.aside.filter(each => !known.includes(each))
      doing = startRound({ files: [], aside: earlierAside, rounds: earlier }, ahead)
      for (const pair of respellingsIn(doing))
        if (known.some(each => each.path === pair.to.path && isRespelled(each)))
          doing = respelled(doing, pair)
      for (const [index, { path, theirs }] of known.entries())
        doing = known.slice(0, index).some(each => each.path === path)
          ? alsoAside(doing, path, theirs)
          : fileCame(doing, path, { kind: 'written', theirs })

      const { checkpoint } = kept(await recordSide(writing, source, line, work.seen))
      const changed = await between(checkpoints, work.seen, checkpoint)
      const present = new Map(changed.map(file => [file.path, file.to]))
      const holds = (path: RelativePath) =>
        stateOf(present.has(path) ? present.get(path)! : (files.get(path)?.from ?? null))
      const met = leftNow().filter(({ path, now }) => holds(path) !== now)
      const looking = asideUntold(met.map(({ path }) => path))
      await (untold === undefined ? looking : looking.catch(untold))
      doing = lookedAfterStop(doing, holds)
    },

    async write(signal?: AbortSignal): Promise<void> {
      await respellDirectories(
        contents,
        source.root,
        leftNow().map(({ path }) => fileAt(path)),
      )
      for (const { pair, answer } of await respellFiles(
        { contents, checkpoints },
        source.root,
        respellingsIn(doing),
      ))
        if (answer.kind === 'written') doing = respelled(doing, pair)
        else if (answer.kind !== 'cannot') await came(pair.from.path, answer)
      const left = leftNow().map(({ path, now, into }) => ({ path, states: [now, into] }))
      await eachContent(checkpoints, left, async ({ path }, [from = null, to = null]) => {
        if (signal?.aborted === true) throw new Hindered('now', 'stopping')
        if (!leftNow().some(file => file.path === path)) return true
        await came(path, await write({ file: fileAt(path), from, to }))
        return stop === null
      })
    },

    done: (): RoundDone => ({ work: doing, ...asideNow(), stop }),
  }
}

/** Counted from here if the landing ends, a copy still brings what was put aside: the base has none of it. */
export async function baseWithout(
  trees: Trees,
  people: WorkInHand['people'],
  there: CheckpointId,
  aside: readonly AsideKept[],
): Promise<WorkInHand['baseIfStopped']> {
  if (aside.length === 0) return null
  const paths = aside.map(({ path }) => path)
  return composed(trees, people, await statesIn(trees, there, paths))
}

/** What came into the source by then is in both, so it is not left in the copy: whatever becomes of it there comes from there. */
export async function baseWithWritten(
  trees: Trees,
  base: CheckpointId,
  rounds: WorkInHand['rounds'],
): Promise<CheckpointId> {
  const written = new Map<RelativePath, FileState>()
  for (const { before, after } of rounds)
    for (const { path, to } of await between(trees.checkpoints, before, after))
      written.set(path, stateOf(to))
  return (await placed(trees, base, written)).checkpoint
}
