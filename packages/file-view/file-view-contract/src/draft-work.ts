import { sameContent, type FileContent } from './content.ts'
import {
  baseOf,
  changesBetween,
  hasAllOfOthers,
  lastSave,
  lostLines,
  mergedByPlace,
  movedNotes,
  movedSave,
  othersChange,
  overlapsOf,
  stillLost,
  textAt,
  withStep,
  type FoundOverlap,
} from './draft-lines.ts'
import type { DraftStep, DraftTodo } from './draft-events.ts'
import type {
  Catching,
  FileDraft,
  FileVersion,
  Incoming,
  Overlaps,
  Said,
  SaveRun,
  Sent,
  SourceIncoming,
  TakingIn,
} from './draft-state.ts'
import { carried } from './lines.ts'
import type { MergeAnswer } from './merging.ts'

/** A file between two states. Which state it comes to is worked out in one place, `land`. */
export type Work = Pick<
  FileDraft,
  | 'read'
  | 'notes'
  | 'isGone'
  | 'isComposing'
  | 'mergesByLines'
  | 'othersSteps'
  | 'heard'
  | 'savedLines'
  | 'savedTakenOut'
  | 'lastTicket'
> &
  Readonly<{ draft: FileContent; overlaps: Overlaps | null; run: SaveRun | null }>

type Todos = readonly DraftTodo[]

export const shownContent = (state: FileDraft): FileContent =>
  state.kind === 'clean' ? state.read.content : state.draft

export const workOf = (state: FileDraft): Work => ({
  read: state.read,
  notes: state.notes,
  isGone: state.isGone,
  isComposing: state.isComposing,
  mergesByLines: state.mergesByLines,
  othersSteps: state.othersSteps,
  heard: state.heard,
  savedLines: state.savedLines,
  savedTakenOut: state.savedTakenOut,
  lastTicket: state.lastTicket,
  draft: shownContent(state),
  overlaps: state.kind === 'overlapping' ? state.overlaps : null,
  run: state.kind === 'overlapping' || state.kind === 'saving' ? state.run : null,
})

export const saying = (work: Work, said: Said | null): Work => ({
  ...work,
  notes: { ...work.notes, said },
})

export function land(work: Work, catching: Catching | null = null, todo: Todos = []): DraftStep {
  const { draft, overlaps, run, ...watched } = work
  const isClean = overlaps === null && isCurrent(work, catching)
  const isAtRest = overlaps !== null || isClean || run === null
  if (isAtRest && catching === null && work.heard.length > 0) return look(work, todo)
  if (overlaps !== null)
    return { state: { kind: 'overlapping', ...watched, draft, overlaps, run, catching }, todo }
  if (isClean && catching?.kind !== 'merging') {
    const { said } = work.notes
    const isOfDraft = said !== null && said.kind !== 'saved' && said.kind !== 'set-aside'
    const notes = isOfDraft ? { ...work.notes, said: null } : work.notes
    return { state: { kind: 'clean', ...watched, notes, othersSteps: [], catching }, todo }
  }
  if (run === null) return { state: { kind: 'drafted', ...watched, draft, catching }, todo }
  if (catching !== null)
    return { state: { kind: 'saving', ...watched, draft, run, step: catching }, todo }
  if (work.isComposing)
    return { state: { kind: 'saving', ...watched, draft, run, step: { kind: 'composing' } }, todo }
  return run.writes < run.mostWrites
    ? write(work, run, todo)
    : land(saying({ ...work, run: null }, leftUnsaved(work, run)), null, todo)
}

/** Whether the draft is the version read last, and what is still to come in is measured against that one too. */
const isCurrent = ({ draft, read }: Work, catching: Catching | null): boolean =>
  sameContent(draft, read.content) &&
  (catching === null ||
    catching.kind === 'looking' ||
    (catching.incoming.kind === 'source' && sameContent(catching.base, read.content)))

function write(work: Work, run: SaveRun, todo: Todos): DraftStep {
  const { draft, overlaps: _none, ...watched } = work
  const writes = run.writes + 1
  const id = `${run.press}/${writes}`
  const request = { id, content: draft, expected: work.read.version }
  return {
    state: {
      kind: 'saving',
      ...watched,
      draft,
      run: { ...run, writes },
      step: { kind: 'sending', id, put: draft },
    },
    todo: [...todo, { kind: 'save', request }],
  }
}

export function unsureOf(work: Work, { id, put }: Sent, run: SaveRun): DraftStep {
  const { overlaps: _none, run: _over, ...watched } = work
  return {
    state: {
      kind: 'unsure',
      ...watched,
      run,
      sent: { id, put },
      step: { kind: 'asking', times: 0 },
      pressedAgain: null,
    },
    todo: [{ kind: 'ask', id, times: 0 }],
  }
}

const leftUnsaved = ({ notes }: Work, { aside }: SaveRun): Said =>
  aside === null
    ? { kind: 'keeps-changing' }
    : { kind: 'set-aside', aside, lines: notes.others.at(-1)?.lines ?? [] }

export function look(work: Work, todo: Todos = [], met: string | null = null): DraftStep {
  const ticket = work.lastTicket + 1
  const looking = { kind: 'looking', ticket, met } as const
  return land({ ...work, lastTicket: ticket }, looking, [...todo, { kind: 'look', ticket, met }])
}

export const shown = (from: FileContent, to: FileContent): Todos =>
  sameContent(from, to) ? [] : [{ kind: 'show', from, to }]

export const goOn = (work: Work, catching: Catching | null, todo: Todos = []): DraftStep =>
  catching === null || catching.kind === 'looking'
    ? land(work, catching, todo)
    : takeIn(work, catching.base, catching.incoming, todo)

/** What was being merged in, for a draft that came to be measured against something else. */
export const rebased = ({ read, overlaps }: Work, catching: Catching | null): Catching | null =>
  catching === null || catching.kind === 'looking'
    ? catching
    : { kind: 'waiting', base: baseOf(read.content, overlaps), incoming: catching.incoming }

/** Merges what came into the draft. `base` is what both were made from. */
export function takeIn(
  work: Work,
  base: FileContent,
  incoming: Incoming,
  todo: Todos = [],
): DraftStep {
  const now = incoming.kind === 'source' ? incoming.now.content : incoming.content
  const { draft } = work
  const as = (next: FileContent, overlaps: Found): DraftStep =>
    arrive(work, { base, incoming, draft: next, overlaps }, todo)
  const isThere = sameContent(draft, now)
  if (isThere && work.run !== null && incoming.kind === 'source' && !sameContent(draft, base))
    return foundSaved(work, base, incoming.now, todo)
  if (isThere || sameContent(base, now)) return as(draft, [])
  if (work.isComposing) return land(work, { kind: 'waiting', base, incoming }, todo)
  if (sameContent(draft, base)) return as(now, [])
  if (
    !work.mergesByLines ||
    typeof base !== 'string' ||
    typeof draft !== 'string' ||
    typeof now !== 'string'
  )
    return as(draft, 'whole')
  const ticket = work.lastTicket + 1
  return land(
    { ...work, lastTicket: ticket },
    { kind: 'merging', ticket, base, draft, now, incoming },
    [...todo, { kind: 'merge', ticket, request: { base, draft, now } }],
  )
}

function foundSaved(work: Work, before: FileContent, read: FileVersion, todo: Todos): DraftStep {
  const { draft, notes, othersSteps } = work
  const lost = stillLost(notes.lost, work.read.content, read.content)
  const said: Said | null =
    lost.length === 0 ? { kind: 'saved', withOthers: hasAllOfOthers(draft, othersSteps) } : null
  return land(
    {
      ...work,
      ...lastSave(before, draft),
      read,
      isGone: false,
      overlaps: null,
      notes: { ...notes, said, lost },
    },
    null,
    todo,
  )
}

export function mergeAnswered(
  work: Work,
  merging: Extract<TakingIn, { kind: 'merging' }>,
  answer: MergeAnswer,
): DraftStep {
  const { base, draft, incoming } = merging
  if (work.isComposing || !sameContent(work.draft, draft)) return takeIn(work, base, incoming)
  if (answer.kind === 'unmerged') return arrive(work, { base, incoming, draft, overlaps: 'whole' })
  return arrive(work, {
    base,
    incoming,
    ...(answer.kind === 'merged'
      ? { draft: answer.content, overlaps: [] }
      : mergedByPlace(merging, answer)),
  })
}

type Found = readonly FoundOverlap[] | 'whole'

type Merged = Readonly<{
  base: FileContent
  incoming: Incoming
  draft: FileContent
  overlaps: Found
}>

function arrive(before: Work, merged: Merged, todo: Todos = []): DraftStep {
  const { base, incoming, draft, overlaps } = merged
  const by = incoming.kind === 'source' ? incoming.by : null
  const changes = changesBetween(before.draft, draft)
  const notes = movedNotes(before.notes, before.draft, draft)
  const others = othersChange(by, changes)
  const isOwn = !sameContent(before.draft, base)
  const hasSettledItself = before.overlaps !== null && overlaps.length === 0
  const work: Work = {
    ...before,
    draft,
    run: hasSettledItself ? null : before.run,
    notes: {
      ...notes,
      justSaved: isOwn || others.length === 0 ? notes.justSaved : null,
      others: isOwn || others.length === 0 ? [...notes.others, ...others] : others,
    },
  }
  const todos = [...todo, ...shown(before.draft, draft)]
  if (incoming.kind === 'source') return follow(work, { base, incoming, overlaps }, todos)
  const { aside, save } = incoming.of
  const step = { from: save.before.content, to: incoming.content }
  const next = { ...work, othersSteps: withStep(work.othersSteps, step) }
  if (overlaps !== 'whole' && overlaps.length === 0)
    return land(losingToAside(before, next), null, todos)
  const lines = overlaps === 'whole' ? [] : overlaps.map(each => each.draft)
  return land(saying({ ...next, run: null }, { kind: 'set-aside', aside, lines }), null, todos)
}

function losingToAside(before: Work, work: Work): Work {
  const { run, draft, notes, read } = work
  if (run === null || run.writes >= run.mostWrites) return work
  let { lastTicket } = work
  const texts = { before: before.draft, now: draft, draft }
  const own = movedSave(before, before.read.content, before.draft)
  const gone = lostLines(own, texts, [])
  const inFile = carried(
    gone.map(({ now }) => now),
    changesBetween(draft, read.content),
  )
  const lost = gone.map((each, at) => ({
    ...each,
    id: (lastTicket += 1),
    by: null,
    now: inFile[at] ?? each.now,
  }))
  return { ...work, lastTicket, notes: { ...notes, lost: [...notes.lost, ...lost] } }
}

const saidOnceLost = (said: Said | null): Said | null =>
  said?.kind === 'saved' || said?.kind === 'not-caught-up' ? null : said

/** The save stays so; whether all of the others is still there is known only of what was saved. */
function saidAfter(said: Said | null, was: FileVersion, now: FileVersion): Said | null {
  if (said?.kind === 'not-caught-up') return null
  return said?.kind === 'saved' && said.withOthers && !sameContent(was.content, now.content)
    ? { ...said, withOthers: false }
    : said
}

function follow(
  work: Work,
  {
    base,
    incoming,
    overlaps: found,
  }: Pick<Merged, 'base' | 'overlaps'> & Readonly<{ incoming: SourceIncoming }>,
  todo: Todos,
): DraftStep {
  const { now, by } = incoming
  let { lastTicket } = work
  const overlaps = recognized(work, found, base, incoming, () => (lastTicket += 1))
  const lost = lostLines(
    work,
    { before: work.read.content, now: now.content, draft: work.draft },
    found === 'whole' ? 'all' : found.map(each => each.now),
  ).map(each => ({ ...each, id: (lastTicket += 1), by }))
  const { notes } = work
  const isStillSo = lost.length === 0 && typeof now.content === 'string'
  const said = isStillSo ? saidAfter(notes.said, work.read, now) : saidOnceLost(notes.said)
  const pointsTo = overlaps?.kind === 'lines' ? overlaps.places[0].id : overlaps?.id
  return land(
    {
      ...work,
      read: now,
      isGone: false,
      overlaps,
      run: work.run && overlaps ? { ...work.run, aside: null } : work.run,
      othersSteps: withStep(work.othersSteps, { from: work.read.content, to: now.content }),
      ...movedSave(work, work.read.content, now.content),
      notes: {
        ...notes,
        said,
        lost: [...stillLost(notes.lost, work.read.content, now.content), ...lost],
      },
      lastTicket,
    },
    null,
    pointsTo === undefined || work.run === null
      ? todo
      : [...todo, { kind: 'point-to', overlap: pointsTo }],
  )
}

/** An overlap where neither side changed again stays the one it was, for whoever has it open. */
function recognized(
  { overlaps: known, read }: Work,
  found: Found,
  base: FileContent,
  { now, by }: SourceIncoming,
  newId: () => number,
): Overlaps | null {
  if (found === 'whole') return { kind: 'whole', id: newId(), was: base, by }
  const left = known?.kind === 'lines' ? [...known.places] : []
  return overlapsOf(
    found.map(each => {
      const theirs = textAt(now.content, each.now)
      const at = left.findIndex(
        old => old.was === each.was && textAt(read.content, old.now) === theirs,
      )
      const [same] = at === -1 ? [] : left.splice(at, 1)
      return { ...each, id: same?.id ?? newId(), by: same === undefined ? by : same.by }
    }),
  )
}
