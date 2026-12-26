import type { CheckpointId, LandingEnd } from '@omne-harness/workspace-contract'
import { MARKS, SIDES } from '../copies/dependencies.ts'
import type { Place, Places } from '../copies/places.ts'
import { kept } from '../copies/trouble.ts'
import type { CheckedBy, CopyRecord, Taking, WorkInHand } from '../copy-txn.ts'
import { createChecking } from './checking.ts'
import type { Commits } from './commits.ts'
import {
  recordSide,
  Stop,
  type InPlace,
  type Landing,
  type LandingDeps,
  type WithCopy,
} from './dependencies.ts'
import { expectBranch, expectWritable } from './expecting.ts'
import { peopleIn } from './people-files.ts'
import { asked, broughtIn, clashing, named, withWhatWasRemoved, type Asked } from './rework.ts'
import { takeIn } from './taking-in.ts'
import { between } from './trees.ts'
import { stopComing } from './coming-again.ts'
import type { Counted } from './remembered.ts'
import { baseWithout } from './writing.ts'

export type Looked =
  | Readonly<{ kind: 'sent-back'; end: LandingEnd }>
  | Readonly<{ kind: 'more' }>
  | Readonly<{ kind: 'waiting'; untilMs: number }>
  | Readonly<{ kind: 'on-record'; landing: Landing & Readonly<{ work: WorkInHand }> }>

type Sides = Readonly<{ from: CheckpointId; people: CheckpointId; into: CheckpointId }>

/** Longer than the check, so that how the check ended is heard of first. */
const CHECK_GRACE_MS = 60_000
const MOST_CHANGED = 2
const namesIn = ({ origin }: CopyRecord) => ({
  left: `${SIDES.copy} (${origin.name})`,
  right: SIDES.source,
})
const MORE: Looked = { kind: 'more' }

/** The source goes into the copy, and what comes of it is seen there: what clashes or fails never is in the source. */
export function createLooking(deps: LandingDeps, places: Places, commits: Commits) {
  const checking = createChecking({ ...deps, places })

  /** Before the copy is counted from there: if the landing ends after that, what was put aside still has to come from the copy. */
  async function noteBase(landing: Landing, base: CheckpointId): Promise<void> {
    const { work, source, line } = landing
    if (work === null || work.aside.length === 0) return
    const { checkpoint } = kept(await recordSide(landing, source, line))
    const baseIfStopped = await baseWithout(landing, base, checkpoint, work.aside)
    await commits.noteWork(landing, work, { baseIfStopped })
  }

  async function sendBack(landing: WithCopy, base: CheckpointId, rework: Asked): Promise<Looked> {
    await noteBase(landing, base)
    return { kind: 'sent-back', end: await commits.sendBack(landing, base, rework) }
  }

  async function take(landing: WithCopy, taking: Taking): Promise<Looked> {
    const base = await takeIn(deps, landing, taking)
    if (taking.rework !== null) return sendBack(landing, base, taking.rework)
    await noteBase(landing, base)
    await commits.takenIn(landing, base)
    return MORE
  }

  async function merged(landing: WithCopy) {
    const { copy, source, inCopy, checkpoints, line } = landing
    const aside = landing.work?.aside ?? []
    const { checkpoint: from } = kept(await recordSide(landing, source, line))
    const { checkpoint: people, apart } = await peopleIn(landing, from, aside)
    const { checkpoint: left } = kept(await recordSide(landing, inCopy, line))
    const { base } = copy.origin
    const names = namesIn(copy)
    const merge = kept(await checkpoints.merge({ base, left, right: people, line, names }))
    if (merge.kind === 'merged' && apart.length === 0)
      return { sides: { from, people, into: merge.checkpoint }, left, rework: null, apart }
    const clashes = merge.kind === 'merged' ? [] : merge.clashes
    const both = { left, people }
    const into =
      merge.kind === 'merged'
        ? merge.checkpoint
        : await withWhatWasRemoved(landing, merge.marked, both, clashes)
    const met = { clashes, aside, apart }
    const rework = await clashing(deps.store, checkpoints, copy.origin, both, met)
    return { sides: { from, people, into }, left, rework, apart }
  }

  async function record(landing: WithCopy, sides: Sides, checked: CheckedBy): Promise<Looked> {
    const { ask, copy, checkpoints, work: before } = landing
    const { from, people, into } = sides
    const files = await between(checkpoints, from, into)
    const paths = files.map(({ path }) => path)
    const marked = new Set<(typeof paths)[number]>()
    for (const mark of MARKS)
      kept(await checkpoints.withLine(into, mark, paths)).paths.forEach(path => marked.add(path))
    if (marked.size > 0) {
      const rework = { kind: 'markers-left', files: named([...marked]) } as const
      return sendBack(landing, people, asked(rework, into))
    }
    await expectWritable(deps, landing, { seen: from, into }, files)
    const work: WorkInHand = {
      source: copy.origin.source,
      landing: ask.landing,
      at: 'writing',
      seen: from,
      people,
      into,
      aside: before?.aside ?? [],
      rounds: before?.rounds ?? [],
      hasWritten: before?.hasWritten ?? false,
      baseIfStopped: null,
      files: named(paths),
      checked,
      recordedAtMs: before?.recordedAtMs ?? deps.now(),
    }
    await commits.recordWork(landing, work)
    const counted = { ...copy, origin: { ...copy.origin, base: people } }
    return { kind: 'on-record', landing: { ...landing, copy: counted, work } }
  }

  /** What was put aside is nowhere but there when a landing ends before it was seen in the copy: it is taken into it then. */
  async function keepAside(landing: InPlace, inCopy: Place): Promise<void> {
    const { copy, work, checkpoints, line } = landing
    const { base } = copy.origin
    if (work === null || work.aside.length === 0 || base !== work.people) return
    const { checkpoint: people } = await peopleIn(landing, work.into, work.aside)
    const { checkpoint: left } = kept(await recordSide(landing, inCopy, line))
    const names = namesIn(copy)
    const merge = kept(await checkpoints.merge({ base, left, right: people, line, names }))
    const into = merge.kind === 'merged' ? merge.checkpoint : merge.marked
    const taking = { left, into, base: people, rework: null }
    await commits.noteTaking(landing, taking)
    const taken = await takeIn(deps, { ...landing, inCopy }, taking)
    const baseIfStopped = await baseWithout(landing, taken, work.into, work.aside)
    await commits.noteWork(landing, work, { baseIfStopped })
    await commits.takenIn(landing, taken)
  }

  async function look(landing: WithCopy, counted: Counted): Promise<Looked> {
    const { ask, checkpoints } = landing
    if (ask.taking !== null) return take(landing, ask.taking)
    expectBranch(landing)
    const { sides, left, rework, apart } = await merged(landing)
    const { people, into } = sides
    let { work } = landing
    if (work !== null && apart.length > 0) {
      const aside = work.aside.filter(each => !apart.includes(each))
      work = await commits.noteWork(landing, work, { aside })
    }
    const bring = async (why: Taking['rework']) => {
      const taking = { left, into, base: people, rework: why }
      await commits.noteTaking(landing, taking)
      return take({ ...landing, work }, taking)
    }
    if (rework !== null) return bring(rework)
    const settings = await checking.settings(landing, into)
    const brought = await between(checkpoints, left, into)
    if (brought.length > 0) {
      const stop = await stopComing(deps, landing, brought, counted)
      if (stop !== null) throw new Stop(stop)
      const isForAgent = settings.kind === 'read' && settings.settings.check === null
      return bring(isForAgent ? broughtIn(brought) : null)
    }

    const checked = await checking.check(landing, into, settings)
    switch (checked.kind) {
      case 'sent-back':
        return sendBack(landing, people, checked.rework)
      case 'changed':
        if ((counted.timesChanged += 1) >= MOST_CHANGED)
          return sendBack(landing, people, checked.rework)
        await commits.waitForSession(landing, null)
        return MORE
      case 'running': {
        const untilMs = deps.now() + checked.forMs + CHECK_GRACE_MS
        await commits.waitForSession(landing, untilMs)
        return { kind: 'waiting', untilMs }
      }
      case 'checked':
        return record(landing, sides, checked.by)
    }
  }

  return { look, keepAside }
}
