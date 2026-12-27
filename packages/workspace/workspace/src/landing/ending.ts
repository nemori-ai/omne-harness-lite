import type { LandingEnd, LandingStop } from '@omne-harness/workspace-contract'
import { lineOf } from '../copies/dependencies.ts'
import type { Place, Places } from '../copies/places.ts'
import { Hindered, ofCopy } from '../copies/trouble.ts'
import type { WorkInHand } from '../copy-txn.ts'
import { NOT_IN_PLACE, type Commits } from './commits.ts'
import { Stop, type InPlace, type LandingDeps } from './dependencies.ts'
import type { Remembered } from './remembered.ts'
import type { Seen } from './rounds-written.ts'
import { baseWithWritten, type Writing } from './writing.ts'

export async function placeOf(
  places: Places,
  { copy: { origin, workspace, copy } }: InPlace,
  which: 'source' | 'copy',
): Promise<Place> {
  const instance = which === 'source' ? origin.source : copy
  const find = () => places.find(origin.tenant, workspace, instance)
  const found = await (which === 'copy' ? ofCopy(find) : find())
  if (found.kind === 'place') return found.place
  throw new Stop(found.kind === 'gone' ? { ...found, kind: `${which}-gone` } : found)
}

/** Whatever cannot be had any more, a landing comes to its end: while it has the place, nobody else lands. */
export function createEnding(
  deps: Pick<LandingDeps, 'now' | 'diagnose'>,
  places: Places,
  commits: Commits,
  remembered: Remembered,
  parts: Readonly<{
    keepAside(landing: InPlace, inCopy: Place): Promise<void>
    see(landing: Writing): Promise<Seen>
  }>,
) {
  const { now } = deps

  async function keepIfItCan(landing: InPlace): Promise<void> {
    const counted = remembered.of(landing.ask.landing)
    try {
      await parts.keepAside(landing, await placeOf(places, landing, 'copy'))
    } catch (error) {
      counted.endingSinceMs ??= now()
      const isOver = now() - counted.endingSinceMs >= landing.ask.terms.awayMs
      if (error instanceof Hindered && error.is === 'now' && !isOver) throw error
      deps.diagnose(`${landing.ask.landing} ends without what was put aside: ${String(error)}`)
    }
  }

  async function countWritten(landing: InPlace, work: WorkInHand): Promise<void> {
    try {
      const since = work.rounds.slice(work.roundsInBase)
      const baseIfStopped = await baseWithWritten(landing, landing.copy.origin.base, since)
      await commits.noteWork(landing, work, { baseIfStopped })
    } catch (error) {
      deps.diagnose(`${landing.ask.landing} ends counted from before it: ${String(error)}`)
    }
  }

  /** Only to be told of, so nothing waits for it. */
  async function commitsIn({ copy, checkpoints }: InPlace): Promise<number> {
    if (copy.as === 'plain') return 0
    const told = await checkpoints.commitsIn(copy.directory).catch(() => null)
    return told?.kind === 'told' ? told.commits : 0
  }

  async function end(landing: InPlace, stop: LandingStop | null): Promise<LandingEnd> {
    const { work } = landing
    if (stop !== null && work !== null) {
      if (work.aside.length > 0) await keepIfItCan(landing)
      else if (work.hasWritten && work.isUnseen !== true) await countWritten(landing, work)
    }
    const made = work?.hasWritten === true ? await commitsIn(landing) : 0
    try {
      return await commits.end(landing, stop, made)
    } catch (error) {
      if (stop === null || work === null) throw error
      if (!(error instanceof Hindered) || error.is !== 'never') throw error
      // Where it was to be counted from is not kept any more: it is counted from where it is.
      await commits.noteWork(landing, work, { baseIfStopped: null })
      return commits.end(landing, stop, made)
    }
  }

  /** What hindered the writing may let the source be read. Else all of the last round counts as written, for a part of it may be there, and it says that this was not seen. */
  async function howFar(landing: InPlace, work: WorkInHand): Promise<Seen> {
    try {
      return await parts.see({ ...landing, source: await placeOf(places, landing, 'source'), work })
    } catch (error) {
      deps.diagnose(`how far ${landing.ask.landing} came is not known: ${String(error)}`)
      const round = { before: work.people, after: work.into }
      const line = lineOf.landed(landing.ask.landing)
      await landing.checkpoints.hold(line, [round.before, round.after])
      const came = { at: 'between', rounds: [...work.rounds, round], hasWritten: true } as const
      const unseen = await commits.noteWork(landing, work, { ...came, isUnseen: true })
      return { work: unseen, isDone: false }
    }
  }

  async function stopWhereItIs(landing: InPlace, stop: LandingStop): Promise<LandingEnd> {
    const { work } = landing
    if (work?.at !== 'writing') return end(landing, stop)
    const seen = await howFar(landing, work)
    return end({ ...landing, work: seen.work }, seen.isDone ? null : stop)
  }

  /** Null: not yet, for it may still be had. */
  async function instead(landing: InPlace, error: unknown): Promise<LandingEnd | null> {
    if (error instanceof Stop) return stopWhereItIs(landing, error.stop)
    const reason = error instanceof Hindered ? error.message : String(error)
    if (error instanceof Hindered && error.is === 'never')
      return stopWhereItIs(landing, { kind: 'unsupported', reason })
    const counted = remembered.of(landing.ask.landing)
    counted.awaySinceMs ??= now()
    const isOver = now() - counted.awaySinceMs >= landing.ask.terms.awayMs
    const side = error instanceof Hindered ? error.side : 'source'
    return isOver && reason !== NOT_IN_PLACE
      ? stopWhereItIs(landing, { kind: `${side}-away`, reason })
      : null
  }

  return { end, instead }
}
