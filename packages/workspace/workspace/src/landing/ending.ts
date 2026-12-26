import type { LandingEnd, LandingStop } from '@omne-harness/workspace-contract'
import { lineOf } from '../copies/dependencies.ts'
import type { Place, Places } from '../copies/places.ts'
import { Hindered, ofCopy } from '../copies/trouble.ts'
import { NOT_IN_PLACE, type Commits } from './commits.ts'
import { Stop, type InPlace, type LandingDeps } from './dependencies.ts'
import type { Remembered } from './remembered.ts'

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
  keepAside: (landing: InPlace, inCopy: Place) => Promise<void>,
) {
  const { now } = deps

  async function keepIfItCan(landing: InPlace): Promise<void> {
    const counted = remembered.of(landing.ask.landing)
    try {
      await keepAside(landing, await placeOf(places, landing, 'copy'))
    } catch (error) {
      counted.endingSinceMs ??= now()
      const isOver = now() - counted.endingSinceMs >= landing.ask.terms.awayMs
      if (error instanceof Hindered && error.is === 'now' && !isOver) throw error
      deps.diagnose(`${landing.ask.landing} ends without what was put aside: ${String(error)}`)
    }
  }

  async function end(landing: InPlace, stop: LandingStop | null): Promise<LandingEnd> {
    const { work } = landing
    if (stop !== null && work !== null && work.aside.length > 0) await keepIfItCan(landing)
    try {
      return await commits.end(landing, stop)
    } catch (error) {
      if (stop === null || work === null) throw error
      if (!(error instanceof Hindered) || error.is !== 'never') throw error
      // Where it was to be counted from is not kept any more: it is counted from where it is.
      await commits.noteWork(landing, work, { baseIfStopped: null })
      return commits.end(landing, stop)
    }
  }

  /** How far the last round came cannot be seen any more, so all of it counts as written: a part of it may be there. */
  async function stopBlind(landing: InPlace, stop: LandingStop): Promise<LandingEnd> {
    const { checkpoints, ask } = landing
    let { work } = landing
    if (work?.at === 'writing') {
      const round = { before: work.people, after: work.into }
      await checkpoints.hold(lineOf.landed(ask.landing), [round.before, round.after])
      const rounds = [...work.rounds, round]
      work = await commits.noteWork(landing, work, { at: 'between', rounds, hasWritten: true })
    }
    return end({ ...landing, work }, stop)
  }

  /** Null: not yet, for it may still be had. */
  async function instead(landing: InPlace, error: unknown): Promise<LandingEnd | null> {
    if (error instanceof Stop) return stopBlind(landing, error.stop)
    const reason = error instanceof Hindered ? error.message : String(error)
    if (error instanceof Hindered && error.is === 'never')
      return stopBlind(landing, { kind: 'unsupported', reason })
    const counted = remembered.of(landing.ask.landing)
    counted.awaySinceMs ??= now()
    const isOver = now() - counted.awaySinceMs >= landing.ask.terms.awayMs
    const side = error instanceof Hindered ? error.side : 'source'
    return isOver && reason !== NOT_IN_PLACE
      ? stopBlind(landing, { kind: `${side}-away`, reason })
      : null
  }

  return { end, instead }
}
