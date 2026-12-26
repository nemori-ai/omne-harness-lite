import type { InstanceId, LandingEnd } from '@omne-harness/workspace-contract'
import { lineOf } from '../copies/dependencies.ts'
import { createPlaces } from '../copies/places.ts'
import { committed, Hindered, kept, readIn } from '../copies/trouble.ts'
import type { SourceStanding } from '../copy-txn.ts'
import { createCommits } from './commits.ts'
import type { InPlace, LandingDeps } from './dependencies.ts'
import { createEnding, placeOf } from './ending.ts'
import { stopForBranch } from './expecting.ts'
import { createLooking } from './looking.ts'
import { createRemembered } from './remembered.ts'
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

export function createLandings(deps: LandingDeps): CopyLandings {
  const { store, now } = deps
  const places = createPlaces(deps)
  const commits = createCommits(deps)
  const { look, keepAside } = createLooking(deps, places, commits)
  const write = createRoundWriting(deps, commits)
  const remembered = createRemembered()
  const { end, instead } = createEnding(deps, places, commits, remembered, keepAside)

  const ended = (landing: InPlace, how: LandingEnd): LandingStep => ({
    kind: 'ended',
    copy: landing.copy.copy,
    end: how,
  })

  /** Which branch it is on is asked again right before the first file and right after the last. */
  async function writeOn(landing: Writing, signal?: AbortSignal): Promise<LandingStep> {
    const onNow = async () => ({ ...landing, source: await placeOf(places, landing, 'source') })
    const before = await onNow()
    // Where it is another one, it is found out that nothing was written, and that is where it stops.
    const isFresh = remembered.wasBegunHere(landing.work) && stopForBranch(before) === null
    const { work, end: over } = await write(before, isFresh, signal)
    const after = { ...before, work }
    if (over === 'done') return ended(after, await end(after, stopForBranch(await onNow())))
    if (over !== 'again') return ended(after, await end(after, over))
    if ((remembered.of(landing.ask.landing).rounds += 1) < MOST_ROUNDS) return MORE
    return ended(after, await end(after, { kind: 'source-keeps-changing' }))
  }

  async function goOn(landing: InPlace, signal?: AbortSignal): Promise<LandingStep> {
    const { work, ask } = landing
    const source = await placeOf(places, landing, 'source')
    if (work?.at === 'writing') return writeOn({ ...landing, source, work }, signal)
    const inCopy = await placeOf(places, landing, 'copy')
    const counted = remembered.of(ask.landing)
    const looked = await look({ ...landing, source, inCopy }, counted)
    switch (looked.kind) {
      case 'sent-back':
        counted.timesTaken = 0
        return ended(landing, looked.end)
      case 'on-record':
        remembered.begin(looked.landing.work)
        return writeOn(looked.landing, signal)
      default:
        return looked
    }
  }

  /** Said after it is done, so that a stop between the two only has it done again. */
  async function letGoOf(source: InstanceId, over: SourceStanding['over']): Promise<void> {
    if (over.length === 0) return
    for (const { landing, workspace } of over) {
      remembered.forget(landing)
      kept(await deps.copies.checkpointsOf(workspace).release(lineOf.landing(landing)))
    }
    const landings = over.map(({ landing }) => landing)
    committed(await store.onCopies('holds-let-go', { source, landings }))
  }

  async function onward(landing: InPlace, signal?: AbortSignal): Promise<LandingStep> {
    try {
      const step = await goOn(landing, signal)
      remembered.of(landing.ask.landing).awaySinceMs = null
      return step
    } catch (error) {
      const over = await instead(landing, error)
      return over === null
        ? { kind: 'hindered', reason: error instanceof Hindered ? error.message : String(error) }
        : ended(landing, over)
    }
  }

  return {
    async due(limit) {
      return readIn(await store.landingsDue(now(), limit))
    },

    async step(source, signal) {
      try {
        const turn = committed(await store.onCopies('next-turn', { source, atMs: now() }))
        await letGoOf(source, turn.over)
        if (turn.acting === null) return { kind: 'idle' }
        if (turn.acting.kind === 'undoing')
          return { kind: 'hindered', reason: 'nobody undoes a landing here yet' }
        const { ask, copy } = turn.acting
        const checkpoints = deps.copies.checkpointsOf(copy.workspace)
        const line = lineOf.landing(ask.landing)
        return await onward({ ask, copy, work: turn.work, checkpoints, line }, signal)
      } catch (error) {
        return { kind: 'hindered', reason: String(error) }
      }
    },
  }
}
