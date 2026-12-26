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
import { Stop, type LandingDeps } from './dependencies.ts'
import { expectBranch } from './expecting.ts'
import { named } from './rework.ts'
import { roundAhead, roundsKept } from './rounds.ts'
import { tellOfRound } from './telling.ts'
import { baseWithout, createRound, type Writing } from './writing.ts'

export type RoundOver = Readonly<{ work: WorkInHand; end: 'done' | 'again' | LandingStop }>

function branchStop(landing: Writing): LandingStop | null {
  try {
    expectBranch(landing)
    return null
  } catch (error) {
    if (error instanceof Stop) return error.stop
    throw error
  }
}

/** What is on record is written, and what came of it is on record before anything is made of it. */
export const createRoundWriting =
  (deps: LandingDeps, commits: Commits) =>
  async (landing: Writing, isBegunHere: boolean, signal?: AbortSignal): Promise<RoundOver> => {
    const { work, checkpoints, ask } = landing
    const ahead = await roundAhead(landing, work)
    const round = createRound(deps, landing, ahead, async aside => {
      await commits.noteWork(landing, work, { aside, hasWritten: true })
    })
    if (!isBegunHere) await round.goOn()
    const stopBefore = isBegunHere ? null : branchStop(landing)
    if (stopBefore === null) await round.write(signal)
    const { work: done, aside, stop: stopped } = round.done()

    const rounds = await roundsKept(landing, work, ahead.earlier, done)
    const all = rounds.flatMap(({ before, after }) => [before, after])
    if (all.length > 0) kept(await checkpoints.hold(lineOf.landed(ask.landing), all))
    await tellOfRound(deps, landing, done, ahead.files)
    const paths = roundsOf(done).flatMap(each => each.map(({ path }) => path))
    const next = await commits.noteWork(landing, work, {
      at: 'between',
      rounds,
      aside,
      hasWritten: hasWritten(done),
      files: named([...new Set(paths)]),
      baseIfStopped: await baseWithout(landing, work.people, work.into, aside),
    })
    const end = endOfRound(done).kind === 'done' ? 'done' : 'again'
    return { work: next, end: stopBefore ?? stopped ?? end }
  }
