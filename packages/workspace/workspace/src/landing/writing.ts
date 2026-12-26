import {
  fileCame,
  lookedAfterStop,
  startRound,
  type CheckpointFile,
  type CheckpointId,
  type FileState,
  type LandingStop,
  type LandingWork,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { Hindered, kept } from '../copies/trouble.ts'
import type { AsideKept, WorkInHand } from '../copy-txn.ts'
import { recordSide, type Landing, type LandingDeps } from './dependencies.ts'
import { fileWriterIn, type FileCame } from './file-writing.ts'
import { composed, statesIn, type RoundAhead, type Trees } from './rounds.ts'
import { between, eachContent, MOST_BYTES, stateOf } from './trees.ts'

export type Writing = Landing & Readonly<{ work: WorkInHand }>
export type RoundDone = Readonly<{
  work: LandingWork
  aside: readonly AsideKept[]
  stop: LandingStop | null
}>

/** One round: each file on the condition that it is as it was seen. */
export function createRound(
  { contents }: Pick<LandingDeps, 'contents'>,
  writing: Writing,
  { files, ahead, earlier }: RoundAhead,
  note: (aside: readonly AsideKept[]) => Promise<void>,
) {
  const { checkpoints, source, work, line } = writing
  const write = fileWriterIn(contents, source.root)
  const keptAs = new Map(work.aside.map(each => [each.path, each.kept]))
  let doing: LandingWork = startRound({ files: [], aside: work.aside, rounds: earlier }, ahead)
  let stop: LandingStop | null = null

  const asideNow = (): readonly AsideKept[] =>
    doing.aside.map(each => ({ ...each, kept: keptAs.get(each.path)! }))
  const leftNow = () => doing.files.filter(({ came }) => came === 'left')
  const fileAt = (path: RelativePath) => files.get(path)!

  /** What another wrote, as a comparison of checkpoints calls it. */
  async function stateAside(path: RelativePath, id: string): Promise<FileState> {
    const read = await contents.readOverwritten(source.root, id, { from: 0, bytes: MOST_BYTES })
    if (read.kind !== 'read')
      throw new Hindered('now', `what was put aside of ${path}: ${read.kind}`)
    const isExecutable = (fileAt(path).from ?? fileAt(path).to)?.isExecutable ?? false
    const file = { path, kind: 'content' as const, bytes: read.value.part, isExecutable }
    const { checkpoint } = kept(await checkpoints.compose({ into: work.seen, files: [file], line }))
    return (await statesIn({ checkpoints, line }, checkpoint, [path])).get(path) ?? null
  }

  async function written(path: RelativePath, aside: string | null): Promise<void> {
    const state = aside === null ? null : await stateAside(path, aside)
    const { from, to } = fileAt(path)
    const isOurs = state === stateOf(from) || state === stateOf(to)
    const theirs = isOurs ? null : state
    doing = fileCame(doing, path, { kind: 'written', theirs })
    if (aside === null || theirs === null) return
    keptAs.set(path, aside)
    // Nothing else tells after a stop that it is there.
    await note(asideNow())
  }

  async function came(path: RelativePath, answer: FileCame): Promise<void> {
    switch (answer.kind) {
      case 'written':
        return written(path, answer.overwritten)
      case 'elsewhere':
        doing = fileCame(doing, path, answer)
        return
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
        if (answer.overwritten !== null) await written(path, answer.overwritten)
        throw new Hindered('now', `whether ${path} was written is not known`)
    }
  }

  /** Only who writes to a file is told what a stop left beside it, so it is written once more as it is. One that was removed comes back for as long as that takes. */
  async function leftBeside(
    path: RelativePath,
    there: CheckpointFile | null,
  ): Promise<string | null> {
    const was = there ?? fileAt(path).from
    const again =
      there === null
        ? [
            { path, from: null, to: was },
            { path, from: was, to: null },
          ]
        : [{ path, from: there, to: there }]
    let found: string | null = null
    await eachContent(checkpoints, [{ states: [stateOf(was)] }], async (_, [bytes = null]) => {
      for (const file of again) {
        const [from, to] = [file.from, file.to].map(side => (side === null ? null : bytes))
        const answer = await write({ file, from: from ?? null, to: to ?? null })
        if (answer.kind === 'away' || answer.kind === 'unknown' || answer.kind === 'gone')
          throw new Hindered('now', `${path} cannot be looked at`)
        if (answer.kind === 'written') found ??= answer.overwritten ?? answer.leftover
      }
    })
    return found
  }

  return {
    /** After a stop: what each file holds tells how far it came. It was at one of two when it stopped, the last that is written or the first that is not. */
    async goOn(): Promise<void> {
      const known = work.aside.filter(
        ({ path, written: by }) =>
          files.has(path) &&
          by.now === stateOf(fileAt(path).from) &&
          by.into === stateOf(fileAt(path).to),
      )
      const earlierAside = work.aside.filter(each => !known.includes(each))
      doing = startRound({ files: [], aside: earlierAside, rounds: earlier }, ahead)
      for (const { path, theirs } of known)
        doing = fileCame(doing, path, { kind: 'written', theirs })

      const { checkpoint } = kept(await recordSide(writing, source, line))
      const changed = await between(checkpoints, work.seen, checkpoint)
      const present = new Map(changed.map(file => [file.path, file.to]))
      const at = (path: RelativePath) =>
        present.has(path) ? present.get(path)! : (fileAt(path)?.from ?? null)
      const holds = (path: RelativePath) => stateOf(at(path))
      const open = leftNow()
      const next = open.findIndex(({ path, into }) => holds(path) !== into)
      const around = next < 0 ? open.slice(-1) : open.slice(Math.max(0, next - 1), next + 1)
      for (const { path, now } of around) {
        if (holds(path) === now) continue
        const beside = await leftBeside(path, at(path))
        if (beside !== null) await written(path, beside)
      }
      doing = lookedAfterStop(doing, holds)
    },

    async write(signal?: AbortSignal): Promise<void> {
      const left = leftNow().map(({ path, now, into }) => ({ path, states: [now, into] }))
      await eachContent(checkpoints, left, async ({ path }, [from = null, to = null]) => {
        if (signal?.aborted === true) throw new Hindered('now', 'stopping')
        await came(path, await write({ file: fileAt(path), from, to }))
        return stop === null
      })
    },

    done: (): RoundDone => ({ work: doing, aside: asideNow(), stop }),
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
