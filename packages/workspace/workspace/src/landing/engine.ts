import type { InstanceId, LandingEnd, LandingStop } from '@omne-harness/workspace-contract'
import { lineOf } from '../copies/dependencies.ts'
import { createPlaces } from '../copies/places.ts'
import { committed, Hindered, readIn } from '../copies/trouble.ts'
import type { WorkInHand } from '../copy-txn.ts'
import { createCommits, NOT_IN_PLACE } from './commits.ts'
import { Stop, type InPlace, type LandingDeps } from './dependencies.ts'
import { createLooking } from './looking.ts'
import { createRoundWriting } from './rounds-written.ts'
import type { Writing } from './writing.ts'

export type LandingStep =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'more' }>
  | Readonly<{ kind: 'waiting'; untilMs: number }>
  | Readonly<{ kind: 'ended'; copy: InstanceId; end: LandingEnd }>
  /** Nothing is lost by it, and it is asked again later. */
  | Readonly<{ kind: 'hindered'; reason: string }>

export type CopyLandings = Readonly<{
  due(limit: number): Promise<Readonly<{ sources: readonly InstanceId[]; nextMs: number | null }>>
  /** The next piece of work on one source. One at a time is at a source; whoever takes over from it just asks for the next. */
  step(source: InstanceId, signal?: AbortSignal): Promise<LandingStep>
}>

const MOST_ROUNDS = 20
const MORE: LandingStep = { kind: 'more' }

type Counted = { rounds: number; timesChanged: number; awaySinceMs: number | null }

export function createLandings(deps: LandingDeps): CopyLandings {
  const { store, now } = deps
  const places = createPlaces(deps)
  const commits = createCommits(deps)
  const { look, keepAside } = createLooking(deps, places, commits)
  const write = createRoundWriting(deps, commits)
  /** Of this process alone. A round that is not among them was begun by another, so it is found out how far that one came. */
  const begun = new Set<string>()
  const counts = new Map<string, Counted>()

  const countedOf = ({ ask: { landing } }: InPlace): Counted => {
    const known = counts.get(landing) ?? { rounds: 0, timesChanged: 0, awaySinceMs: null }
    counts.set(landing, known)
    return known
  }
  const nameOf = ({ landing, seen, into }: WorkInHand) => `${landing} ${seen} ${into}`

  async function ended(landing: InPlace, end: LandingEnd): Promise<LandingStep> {
    // One that was sent back goes on under its own name, and so does what it holds.
    if (end.kind !== 'sent-back') {
      counts.delete(landing.ask.landing)
      await landing.checkpoints.release(landing.line)
    }
    return { kind: 'ended', copy: landing.copy.copy, end }
  }
  async function end(landing: InPlace, stop: LandingStop | null): Promise<LandingStep> {
    if (stop !== null && stop.kind !== 'copy-gone' && (landing.work?.aside.length ?? 0) > 0)
      await keepAside(landing, await placeOf(landing, 'copy'))
    return ended(landing, await commits.end(landing, stop))
  }

  async function placeOf(landing: InPlace, which: 'source' | 'copy') {
    const { origin, workspace, copy } = landing.copy
    const instance = which === 'source' ? origin.source : copy
    const found = await places.find(origin.tenant, workspace, instance)
    if (found.kind === 'place') return found.place
    throw new Stop(found.kind === 'gone' ? { ...found, kind: `${which}-gone` } : found)
  }

  async function writeOn(landing: Writing, signal?: AbortSignal): Promise<LandingStep> {
    const { work, end: over } = await write(landing, begun.delete(nameOf(landing.work)), signal)
    const after = { ...landing, work }
    if (over === 'done') return end(after, null)
    if (over !== 'again') return end(after, over)
    return (countedOf(landing).rounds += 1) >= MOST_ROUNDS
      ? end(after, { kind: 'source-keeps-changing' })
      : MORE
  }

  async function goOn(landing: InPlace, signal?: AbortSignal): Promise<LandingStep> {
    const { work } = landing
    const source = await placeOf(landing, 'source')
    if (work?.at === 'writing') return writeOn({ ...landing, source, work }, signal)
    const inCopy = await placeOf(landing, 'copy')
    const looked = await look({ ...landing, source, inCopy }, countedOf(landing))
    switch (looked.kind) {
      case 'sent-back':
        return ended(landing, looked.end)
      case 'on-record':
        begun.add(nameOf(looked.landing.work))
        return writeOn(looked.landing, signal)
      default:
        return looked
    }
  }

  /** How far the last round came cannot be seen any more, so all of it counts as written: a part of it may be there. */
  async function stopBlind(landing: InPlace, stop: LandingStop): Promise<LandingStep> {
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

  async function hindered(landing: InPlace, { is, message }: Hindered): Promise<LandingStep> {
    if (is === 'never') return stopBlind(landing, { kind: 'unsupported', reason: message })
    const counted = countedOf(landing)
    counted.awaySinceMs ??= now()
    const isOver = now() - counted.awaySinceMs >= landing.ask.terms.awayMs
    // Once it is on record it is written to its end, however long that takes.
    return isOver && landing.work?.at !== 'writing' && message !== NOT_IN_PLACE
      ? end(landing, { kind: 'source-away', reason: message })
      : { kind: 'hindered', reason: message }
  }

  async function instead(landing: InPlace, error: unknown): Promise<LandingStep> {
    if (error instanceof Stop) return stopBlind(landing, error.stop)
    return hindered(landing, error instanceof Hindered ? error : new Hindered('now', String(error)))
  }

  return {
    async due(limit) {
      return readIn(await store.landingsDue(now(), limit))
    },

    async step(source, signal) {
      try {
        const turn = committed(await store.onCopies('next-turn', { source, atMs: now() }))
        if (turn.expired !== null) {
          const { landing, workspace } = turn.expired
          counts.delete(landing)
          await deps.copies.checkpointsOf(workspace).release(lineOf.landing(landing))
        }
        if (turn.acting === null) return { kind: 'idle' }
        if (turn.acting.kind === 'undoing')
          return { kind: 'hindered', reason: 'nobody undoes a landing here yet' }
        const { ask, copy } = turn.acting
        const checkpoints = deps.copies.checkpointsOf(copy.workspace)
        const line = lineOf.landing(ask.landing)
        const landing = { ask, copy, work: turn.work, checkpoints, line }
        const step = await goOn(landing, signal).catch(error => instead(landing, error))
        const counted = counts.get(ask.landing)
        if (counted !== undefined && step.kind !== 'hindered') counted.awaySinceMs = null
        return step
      } catch (error) {
        return { kind: 'hindered', reason: String(error) }
      }
    },
  }
}
