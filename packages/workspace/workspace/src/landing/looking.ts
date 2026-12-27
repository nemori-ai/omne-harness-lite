import type { CheckpointId, LandingEnd, RelativePath } from '@omne-harness/workspace-contract'
import { marksLeft } from '../copies/marks-left.ts'
import type { Place, Places } from '../copies/places.ts'
import { lineOf } from '../copies/dependencies.ts'
import { kept } from '../copies/trouble.ts'
import { clashingWith, type CheckedBy, type Taking, type WorkInHand } from '../copy-txn.ts'
import { createChecking } from './checking.ts'
import type { Commits } from './commits.ts'
import {
  recordCopy,
  recordSide,
  Stop,
  type InPlace,
  type Landing,
  type LandingDeps,
  type WithCopy,
} from './dependencies.ts'
import { expectBranch, expectWritable } from './expecting.ts'
import { peopleIn } from './people-files.ts'
import { asideSince } from './put-aside.ts'
import {
  asked,
  asTaken,
  broughtIn,
  broughtByNow,
  clashingIn,
  lookAt,
  named,
  untoldOf,
  whatCame,
  type Asked,
} from './rework.ts'
import { countedFrom, mergedNow, namesIn, type Sides } from './merging-sides.ts'
import { createEarly } from './early.ts'
import { takeIn } from './taking-in.ts'
import { tellOfTaking } from './telling.ts'
import { areAmong, between, type FileBetween } from './trees.ts'
import { copyCannotTake, stopComing } from './coming-again.ts'
import type { Counted } from './remembered.ts'
import { baseWithout } from './writing.ts'

export type Looked =
  | Readonly<{ kind: 'sent-back'; end: LandingEnd }>
  | Readonly<{ kind: 'more' }>
  | Readonly<{ kind: 'waiting'; untilMs: number }>
  | Readonly<{ kind: 'on-record'; landing: Landing & Readonly<{ work: WorkInHand }> }>

const MOST_CHANGED = 2
const MORE: Looked = { kind: 'more' }

/** Before the copy is counted from there: if the landing ends after that, what was put aside still has to come from the copy. */
async function noteBase(commits: Commits, landing: Landing, base: CheckpointId): Promise<void> {
  const { work, source, line } = landing
  if (work === null || work.aside.length === 0) return
  const { checkpoint } = kept(await recordSide(landing, source, line, base))
  const baseIfStopped = await baseWithout(landing, base, checkpoint, work.aside)
  await commits.noteWork(landing, work, { baseIfStopped })
}

async function takingOfAside(
  commits: Commits,
  landing: InPlace,
  work: WorkInHand,
  inCopy: Place,
): Promise<Taking | null> {
  const { copy, checkpoints, line } = landing
  const { base } = copy.origin
  if (base !== work.people) return null
  const { checkpoint: people } = await peopleIn(landing, work.into, work.aside)
  const { checkpoint: left } = await recordCopy(landing, inCopy, line, base)
  const names = namesIn(copy)
  const merge = kept(await checkpoints.merge({ base, left, right: people, line, names }))
  const into = merge.kind === 'merged' ? merge.checkpoint : merge.marked
  const isFrom = await countedFrom(landing, { base, people }, merge)
  const taking = { left, into, base: isFrom, rework: null, brought: null }
  await commits.noteTaking(landing, taking)
  return taking
}

/** What was put aside is nowhere but there when a landing ends before it was seen in the copy: it is taken into it then, after what came in halfway. */
async function keepAside(
  deps: LandingDeps,
  commits: Commits,
  landing: InPlace,
  inCopy: Place,
): Promise<void> {
  const { copy, work, checkpoints } = landing
  if (work === null || work.aside.length === 0) return
  const taking = copy.more.taking ?? (await takingOfAside(commits, landing, work, inCopy))
  if (taking === null) return
  const taken = await takeIn(deps, { ...landing, inCopy }, taking)
  const baseIfStopped = await baseWithout(landing, taken.base, work.into, work.aside)
  await commits.noteWork(landing, work, { baseIfStopped })
  await commits.takenIn(landing, taking, taken.base, null, untoldOf(taking, taken.left))
  await checkpoints.release(lineOf.early(copy.copy))
}

function renamedBy({ ask, copy, work }: WithCopy, files: readonly FileBetween[]) {
  const earlier = work?.renames ?? copy.more.renamedHalfway ?? []
  const renamed = files.flatMap(({ path: to, firstName: from }) =>
    from === undefined ? [] : [{ from, to, landing: ask.landing }],
  )
  const again = new Set(renamed.map(({ to }) => to))
  return [...earlier.filter(({ to }) => !again.has(to)), ...renamed]
}

/** The source goes into the copy, and what comes of it is seen there: what clashes or fails never is in the source. */
export function createLooking(deps: LandingDeps, places: Places, commits: Commits) {
  const checking = createChecking({ ...deps, places, commits })
  const early = createEarly(deps, places)

  async function sendBack(
    landing: WithCopy,
    base: CheckpointId,
    rework: Asked,
    taken: Taking | null = null,
  ): Promise<Looked> {
    await noteBase(commits, landing, base)
    return { kind: 'sent-back', end: await commits.sendBack(landing, base, rework, taken) }
  }

  async function letGoOf({ work, ...landing }: WithCopy, told: readonly string[]): Promise<void> {
    const aside = work?.aside.filter(each => !told.includes(each.kept)) ?? []
    if (work === null || aside.length === work.aside.length) return
    await commits.noteWork({ ...landing, work }, work, { aside })
  }

  async function take(landing: WithCopy, taking: Taking): Promise<Looked> {
    const { base, came, left } = await takeIn(deps, landing, taking)
    await tellOfTaking(deps, landing, taking, came)
    const brought = broughtByNow(taking, came)
    const line = lineOf.early(landing.copy.copy)
    if (taking.rework !== null) {
      const rework = asTaken(taking.rework, came, new Set(left.map(({ path }) => path)))
      if (rework === null) throw new Stop(copyCannotTake(left))
      await letGoOf(landing, taking.toldApart ?? [])
      const sent = await sendBack(landing, base, rework, { ...taking, brought })
      await landing.checkpoints.release(line)
      return sent
    }
    await noteBase(commits, landing, base)
    await commits.takenIn(landing, taking, base, brought)
    await landing.checkpoints.release(line)
    return MORE
  }

  const asideAt = async ({ source }: WithCopy, paths: readonly RelativePath[], ms: number) =>
    (await asideSince(deps.contents, source.root, paths, ms)).map(({ id }) => id)

  async function record(landing: WithCopy, sides: Sides, checked: CheckedBy): Promise<Looked> {
    const { ask, copy, checkpoints, work: before } = landing
    const { from, people, into } = sides
    const files = await between(checkpoints, from, into)
    const paths = files.map(({ path }) => path)
    const written = files.flatMap(({ path, to }) => (to === null ? [] : [path]))
    const marked = await marksLeft(checkpoints, { base: from, now: into }, copy.more, written)
    if (marked.length > 0) {
      const rework = { kind: 'markers-left', files: named(marked) } as const
      return sendBack(landing, people, asked(rework, into))
    }
    const { origin } = copy
    const at = { tenant: landing.source.root.tenant, line: origin.line, source: landing.source.at }
    await expectWritable(deps, landing, { seen: from, into }, files, paths =>
      deps.permits.mayWrite({ ...at, paths }),
    )
    const recordedAtMs = before?.recordedAtMs ?? deps.now()
    // Of another landing, whatever the clock says: nothing of this one is written yet.
    const lookedAt = before?.lookedAt ?? (await asideAt(landing, paths, recordedAtMs))
    const work: WorkInHand = {
      source: copy.origin.source,
      landing: ask.landing,
      at: 'writing',
      seen: from,
      people,
      into,
      aside: before?.aside ?? [],
      lookedAt,
      rounds: before?.rounds ?? [],
      roundsInBase: before?.rounds.length ?? 0,
      hasWritten: before?.hasWritten ?? false,
      baseIfStopped: null,
      files: named(paths),
      renames: renamedBy(landing, files),
      checked,
      recordedAtMs,
    }
    await commits.recordWork(landing, work)
    const counted = { ...copy, origin: { ...copy.origin, base: people } }
    return { kind: 'on-record', landing: { ...landing, copy: counted, work } }
  }

  async function look(landing: WithCopy, counted: Counted): Promise<Looked> {
    const { ask, checkpoints } = landing
    if (ask.check?.end === null && deps.now() < ask.check.untilMs)
      return { kind: 'waiting', untilMs: ask.check.untilMs }
    const { taking } = landing.copy.more
    if (taking?.by === ask.landing) return take(landing, taking)
    if (taking !== null) {
      await early.goOn(landing.copy, taking)
      return MORE
    }
    const { clash, isClashUntold } = landing.copy.more
    if (clash !== null && isClashUntold === true)
      return sendBack(landing, landing.copy.origin.base, asked(clashingWith(clash), clash))
    await expectBranch(landing)
    const merged = await mergedNow(deps.store, landing)
    const { sides, left, intoCopy, rework, apart, counting } = merged
    const { people, into } = sides
    const brought = await between(checkpoints, left, intoCopy)
    const isClashing = areAmong(clashingIn(rework))
    const came = brought.filter(file => !isClashing(file))
    const whole = await whatCame(deps.store, checkpoints, landing.copy.origin, people, came)
    const bring = async (why: Taking['rework']) => {
      const told = apart.length > 0 ? { toldApart: apart.map(({ kept: id }) => id) } : {}
      const taking = { left, into: intoCopy, ...counting, rework: why, brought: whole, ...told }
      await commits.noteTaking(landing, taking)
      return take(landing, taking)
    }
    if (rework !== null) return bring(rework)
    const settings = await checking.settings(landing, into)
    const isForAgent = settings.kind === 'read' && settings.settings.check === null
    if (whole !== null) {
      const stop = await stopComing(deps, landing, brought, counted)
      if (stop !== null) throw new Stop(stop)
      return bring(isForAgent ? broughtIn(brought, whole) : null)
    }
    const { unlooked = null } = landing.copy.more
    if (unlooked !== null && isForAgent) return sendBack(landing, people, lookAt(unlooked))

    const checked = await checking.check(landing, into, settings)
    switch (checked.kind) {
      case 'sent-back':
        return sendBack(landing, people, checked.rework)
      case 'changed':
        if ((counted.timesChanged += 1) >= MOST_CHANGED)
          return sendBack(landing, people, checked.rework)
        await commits.wantCheck(landing, null)
        return MORE
      case 'running':
        return { kind: 'waiting', untilMs: checked.untilMs }
      case 'checked':
        return record(landing, sides, checked.by)
    }
  }

  return {
    look,
    keepAside: (landing: InPlace, inCopy: Place) => keepAside(deps, commits, landing, inCopy),
  }
}
