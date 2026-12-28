import type {
  CheckpointId,
  FilesNamed,
  LandingEnd,
  LandingStop,
} from '@omne-harness/workspace-contract'
import { lineOf } from '../copies/dependencies.ts'
import { committed, Hindered, kept, readIn } from '../copies/trouble.ts'
import {
  heldBy,
  type Brought,
  type CheckAsked,
  type ClashHeld,
  type CopyRecord,
  type Taking,
  type WorkInHand,
} from '../copy-txn.ts'
import type { UndoingEnd } from '../transactions/undoing.ts'
import type { InPlace, LandingDeps, Placing } from './dependencies.ts'
import type { Asked } from './rework.ts'

type Placed<T> = Exclude<T, { kind: 'not-in-place' }>

/** Another goes on with it, or its copy was discarded: this one has nothing left to do. */
function inPlace<T extends { kind: string }>(answer: T): Placed<T> {
  if (answer.kind === 'not-in-place') throw new Hindered('now', NOT_IN_PLACE)
  return answer as Placed<T>
}
export const NOT_IN_PLACE = 'the place is held by another'

export const createCommits = ({ store, now }: Pick<LandingDeps, 'store' | 'now'>) => {
  const of = ({ at: source, landing }: Pick<Placing, 'at' | 'landing'>) => ({
    source,
    landing,
    atMs: now(),
  })

  /** Held before anything says that it is counted from there, and the one before let go of after. */
  async function countedFrom<T>(
    { copy, checkpoints }: Pick<InPlace, 'copy' | 'checkpoints'>,
    base: CheckpointId | null,
    /** Null: it was not moved. */
    commit: () => Promise<T>,
    clash: ClashHeld | null = copy.more.clash,
  ): Promise<T> {
    const line = lineOf.copy(copy.copy)
    const origin = { ...copy.origin, base: base ?? copy.origin.base }
    const [was, is] = [heldBy(copy), heldBy({ ...copy, origin, more: { ...copy.more, clash } })]
    const come = [...is].filter(each => !was.has(each) || each === base)
    if (come.length > 0) kept(await checkpoints.hold(line, come))
    const answer = await commit()
    if (answer === null) return answer
    const gone = [...was].filter(each => !is.has(each))
    if (gone.length > 0) await checkpoints.release(line, gone)
    return answer
  }

  return {
    countedFrom,

    async noteTaking(landing: InPlace, taking: Taking): Promise<void> {
      const at = of(landing)
      const noted = { ...taking, sinceMs: at.atMs }
      const { left, into, base } = taking
      const { checkpoints, copy } = landing
      // Kept with the copy: it has half of it still if this landing ends on the way.
      kept(await checkpoints.hold(lineOf.early(copy.copy), [left, into, base]))
      inPlace(committed(await store.onCopies('note-taking', { ...at, taking: noted })))
    },

    takenIn: (
      landing: InPlace,
      { left, into }: Taking,
      base: CheckpointId,
      brought: Brought | null,
      clash: ClashHeld | null = null,
    ): Promise<void> =>
      countedFrom(
        landing,
        base,
        async () => {
          const command = { ...of(landing), taking: { left, into }, base, clash, brought }
          inPlace(committed(await store.onCopies('taken-in', command)))
        },
        clash ?? landing.copy.more.clash,
      ),

    async wantCheck(landing: InPlace, check: Omit<CheckAsked, 'end'> | null): Promise<void> {
      inPlace(committed(await store.onCopies('want-check', { ...of(landing), check })))
    },

    recordWork: (landing: InPlace, work: WorkInHand): Promise<void> =>
      countedFrom(landing, work.people, async () => {
        const command = { work, base: work.people, atMs: now() }
        inPlace(committed(await store.onCopies('record-work', command)))
      }),

    async recordUndoing(work: WorkInHand): Promise<void> {
      const command = { work, base: null, atMs: now() }
      inPlace(committed(await store.onCopies('record-work', command)))
    },

    async endUndoing(
      at: Pick<Placing, 'at' | 'landing'>,
      end: UndoingEnd,
      files: FilesNamed,
    ): Promise<void> {
      inPlace(committed(await store.onCopies('end-undoing', { ...of(at), end, files })))
    },

    async noteWork(
      landing: Placing & Readonly<{ copy?: CopyRecord }>,
      work: WorkInHand,
      came: Partial<WorkInHand>,
    ): Promise<WorkInHand> {
      const next = { ...work, ...came }
      const { at, aside, lookedAt, rounds, hasWritten, isUnseen, files, baseIfStopped } = next
      const seen = isUnseen === true ? { isUnseen } : {}
      const noted = { at, aside, lookedAt, rounds, hasWritten, ...seen, files, baseIfStopped }
      // Its time may be up without anybody here: then the copy is counted from there at once.
      if (baseIfStopped !== null && landing.copy !== undefined)
        kept(await landing.checkpoints.hold(lineOf.copy(landing.copy.copy), [baseIfStopped]))
      inPlace(committed(await store.onCopies('note-work', { ...of(landing), ...noted })))
      return next
    },

    sendBack: (
      landing: InPlace,
      base: CheckpointId,
      { cause, asked }: Asked,
      taken: Pick<Taking, 'left' | 'into' | 'brought'> | null,
    ): Promise<LandingEnd> => {
      const clash =
        asked.kind === 'clashing' && taken !== null
          ? { clashes: asked.clashes, own: taken.left, source: asked.source }
          : landing.copy.more.clash
      const brought = taken?.brought ?? null
      const taking = taken === null ? null : { left: taken.left, into: taken.into }
      const command = { ...of(landing), cause, rework: asked, base, clash, taking, brought }
      return countedFrom(
        landing,
        base,
        async () => inPlace(committed(await store.onCopies('send-back', command))).end,
        clash,
      )
    },

    async end(landing: InPlace, stop: LandingStop | null, commits: number): Promise<LandingEnd> {
      const { copy, ask } = landing
      const { work } = readIn(await store.sourceAt(copy.origin.source))
      const base = stop === null ? (work?.into ?? null) : (work?.baseIfStopped ?? null)
      const command = { ...of(landing), stop, commits }
      const ended = await countedFrom(
        landing,
        base,
        async () => inPlace(committed(await store.onCopies('end-landing', command))),
        stop === null ? null : copy.more.clash,
      )
      return stop === null
        ? { kind: 'landed', landing: ended.landing ?? ask.landing }
        : { kind: 'stopped', stop, landing: ended.landing }
    },
  }
}
export type Commits = ReturnType<typeof createCommits>
