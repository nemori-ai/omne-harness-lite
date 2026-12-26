import {
  endOfRound,
  hasWritten,
  roundsOf,
  type LandingStop,
} from '@omne-harness/workspace-contract'
import { lineOf } from '../copies/dependencies.ts'
import { kept } from '../copies/trouble.ts'
import type { WorkInHand } from '../copy-txn.ts'
import type { Commits } from './commits.ts'
import type { LandingDeps } from './dependencies.ts'
import { stopForBranch } from './expecting.ts'
import { named } from './rework.ts'
import { roundAhead, roundsKept } from './rounds.ts'
import { tellOfRound } from './telling.ts'
import { createRound, type Writing } from './writing.ts'

export type RoundOver = Readonly<{ work: WorkInHand; end: 'done' | 'again' | LandingStop }>

export type Seen = Readonly<{ work: WorkInHand; isDone: boolean }>

export function createRoundWriting(deps: LandingDeps, commits: Commits) {
  async function begin(landing: Writing) {
    const ahead = await roundAhead(landing, landing.work)
    const round = createRound(deps, landing, ahead, async noted => {
      await commits.noteWork(landing, landing.work, { ...noted, hasWritten: true })
    })
    return { ahead, round }
  }

  /** What came of it is on record before anything is made of it. */
  async function noteDone(
    landing: Writing,
    { ahead, round }: Awaited<ReturnType<typeof begin>>,
  ): Promise<WorkInHand> {
    const { work, checkpoints, ask } = landing
    const { work: done, aside, lookedAt } = round.done()

    const rounds = await roundsKept(landing, work, ahead.earlier, done)
    const all = rounds.flatMap(({ before, after }) => [before, after])
    if (all.length > 0) kept(await checkpoints.hold(lineOf.landed(ask.landing), all))
    await tellOfRound(deps, landing, done, ahead.files)
    const paths = roundsOf(done).flatMap(each => each.map(({ path }) => path))
    return commits.noteWork(landing, work, {
      at: 'between',
      rounds,
      aside,
      lookedAt,
      hasWritten: hasWritten(done),
      files: named([...new Set(paths)]),
      baseIfStopped: null,
    })
  }

  return {
    async write(landing: Writing, isBegunHere: boolean, signal?: AbortSignal): Promise<RoundOver> {
      const begun = await begin(landing)
      if (!isBegunHere) await begun.round.goOn()
      const stopBefore = isBegunHere ? null : await stopForBranch(landing)
      if (stopBefore === null) await begun.round.write(signal)
      const { work: done, stop } = begun.round.done()
      const work = await noteDone(landing, begun)
      const end = endOfRound(done).kind === 'done' ? 'done' : 'again'
      return { work, end: stopBefore ?? stop ?? end }
    },

    /** No more is written: only how far it came. */
    async see(landing: Writing): Promise<Seen> {
      const begun = await begin(landing)
      await begun.round.goOn(error =>
        deps.diagnose(`what others wrote meanwhile may be put aside and untold: ${String(error)}`),
      )
      const isAll = endOfRound(begun.round.done().work).kind === 'done'
      const isDone = isAll && (await stopForBranch(landing)) === null
      return { work: await noteDone(landing, begun), isDone }
    },
  }
}
