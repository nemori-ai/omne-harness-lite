import type { CheckpointId, LandingEnd, LandingStop } from '@omne-harness/workspace-contract'
import { lineOf } from '../copies/dependencies.ts'
import { committed, Hindered, kept, readIn } from '../copies/trouble.ts'
import type { Taking, WorkInHand } from '../copy-txn.ts'
import type { InPlace, LandingDeps } from './dependencies.ts'
import type { Asked } from './rework.ts'

type Placed<T> = Exclude<T, { kind: 'not-in-place' }>

/** Another goes on with it, or its copy was discarded: this one has nothing left to do. */
function inPlace<T extends { kind: string }>(answer: T): Placed<T> {
  if (answer.kind === 'not-in-place') throw new Hindered('now', NOT_IN_PLACE)
  return answer as Placed<T>
}
export const NOT_IN_PLACE = 'the place is held by another'

export const createCommits = ({ store, now }: Pick<LandingDeps, 'store' | 'now'>) => {
  const of = ({ copy, ask }: InPlace) => ({
    source: copy.origin.source,
    landing: ask.landing,
    atMs: now(),
  })

  /** Held before anything says that it is counted from there, and the one before let go of after. */
  async function countedFrom<T>(
    { copy, checkpoints }: InPlace,
    base: CheckpointId | null,
    commit: () => Promise<T>,
  ): Promise<T> {
    const line = lineOf.copy(copy.copy)
    if (base !== null) kept(await checkpoints.hold(line, [base]))
    const answer = await commit()
    const { base: before, start } = copy.origin
    if (base !== null && before !== base && before !== start)
      await checkpoints.release(line, [before])
    return answer
  }

  return {
    async noteTaking(landing: InPlace, taking: Taking): Promise<void> {
      const at = of(landing)
      const noted = { ...taking, sinceMs: at.atMs }
      inPlace(committed(await store.onCopies('note-taking', { ...at, taking: noted })))
    },

    takenIn: (landing: InPlace, base: CheckpointId): Promise<void> =>
      countedFrom(landing, base, async () => {
        inPlace(committed(await store.onCopies('taken-in', { ...of(landing), base })))
      }),

    async waitForSession(landing: InPlace, untilMs: number | null): Promise<void> {
      inPlace(committed(await store.onCopies('wait-for-session', { ...of(landing), untilMs })))
    },

    recordWork: (landing: InPlace, work: WorkInHand): Promise<void> =>
      countedFrom(landing, work.people, async () => {
        const command = { work, base: work.people, atMs: now() }
        inPlace(committed(await store.onCopies('record-work', command)))
      }),

    async noteWork(
      landing: InPlace,
      work: WorkInHand,
      came: Partial<WorkInHand>,
    ): Promise<WorkInHand> {
      const next = { ...work, ...came }
      const { at, aside, lookedAt, rounds, hasWritten, isUnseen, files, baseIfStopped } = next
      const seen = isUnseen === true ? { isUnseen } : {}
      const noted = { at, aside, lookedAt, rounds, hasWritten, ...seen, files, baseIfStopped }
      // Its time may be up without anybody here: then the copy is counted from there at once.
      if (baseIfStopped !== null)
        kept(await landing.checkpoints.hold(lineOf.copy(landing.copy.copy), [baseIfStopped]))
      inPlace(committed(await store.onCopies('note-work', { ...of(landing), ...noted })))
      return next
    },

    sendBack: (
      landing: InPlace,
      base: CheckpointId,
      { cause, asked }: Asked,
    ): Promise<LandingEnd> =>
      countedFrom(landing, base, async () => {
        const command = { ...of(landing), cause, rework: asked, base }
        return inPlace(committed(await store.onCopies('send-back', command))).end
      }),

    async end(landing: InPlace, stop: LandingStop | null): Promise<LandingEnd> {
      const { copy, ask } = landing
      const { work } = readIn(await store.sourceAt(copy.origin.source))
      const base = stop === null ? (work?.into ?? null) : (work?.baseIfStopped ?? null)
      const command = { ...of(landing), stop, tell: [] }
      const ended = await countedFrom(landing, base, async () =>
        inPlace(committed(await store.onCopies('end-landing', command))),
      )
      return stop === null
        ? { kind: 'landed', landing: ended.landing ?? ask.landing }
        : { kind: 'stopped', stop, landing: ended.landing }
    },
  }
}
export type Commits = ReturnType<typeof createCommits>
