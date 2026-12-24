import { sameContent, type FileContent } from './content.ts'
import {
  baseOf,
  changesBetween,
  lostLines,
  mergedByPlace,
  movedNotes,
  othersChange,
  overlapsOf,
  stillLost,
  textAt,
  type FoundOverlap,
} from './draft-lines.ts'
import type { DraftStep, DraftTodo } from './draft-events.ts'
import type {
  Catching,
  FileDraft,
  Incoming,
  Overlaps,
  Said,
  SaveRun,
  Sent,
  SourceIncoming,
  TakingIn,
} from './draft-state.ts'
import { untouched } from './lines.ts'
import type { MergeAnswer } from './merging.ts'

/** A file between two states. Which state it comes to is worked out in one place, `land`. */
export type Work = Pick<
  FileDraft,
  | 'read'
  | 'notes'
  | 'isGone'
  | 'isComposing'
  | 'mergesByLines'
  | 'hasOthersChanges'
  | 'heard'
  | 'savedLines'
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
  hasOthersChanges: state.hasOthersChanges,
  heard: state.heard,
  savedLines: state.savedLines,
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
    return { state: { kind: 'clean', ...watched, notes, hasOthersChanges: false, catching }, todo }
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
  if (sameContent(draft, now)) {
    const isSaved = work.run !== null && !sameContent(draft, base)
    const said: Said = { kind: 'saved', withOthers: work.hasOthersChanges }
    return arrive(
      isSaved ? saying(work, said) : work,
      { base, incoming, draft, overlaps: [] },
      todo,
    )
  }
  if (sameContent(base, now)) return as(draft, [])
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
    hasOthersChanges: before.hasOthersChanges || (isOwn && !sameContent(before.draft, draft)),
    notes: {
      ...notes,
      justSaved: isOwn || others.length === 0 ? notes.justSaved : null,
      others: isOwn || others.length === 0 ? [...notes.others, ...others] : others,
    },
  }
  const todos = [...todo, ...shown(before.draft, draft)]
  if (incoming.kind === 'source') return follow(work, { base, incoming, overlaps }, todos)
  if (overlaps !== 'whole' && overlaps.length === 0) return land(work, null, todos)
  const lines = overlaps === 'whole' ? [] : overlaps.map(each => each.draft)
  const said: Said = { kind: 'set-aside', aside: incoming.of.aside, lines }
  return land(saying({ ...work, run: null }, said), null, todos)
}

/** The version read last becomes the one that came. */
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
    work.savedLines,
    { before: work.read.content, now: now.content, draft: work.draft },
    found === 'whole' ? 'all' : found.map(each => each.now),
  ).map(each => ({ ...each, id: (lastTicket += 1), by }))
  const { notes } = work
  const isStillSo = lost.length === 0 && typeof now.content === 'string'
  const said =
    notes.said?.kind === 'not-caught-up' || (notes.said?.kind === 'saved' && !isStillSo)
      ? null
      : notes.said
  const pointsTo = overlaps?.kind === 'lines' ? overlaps.places[0].id : overlaps?.id
  return land(
    {
      ...work,
      read: now,
      isGone: false,
      overlaps,
      savedLines: untouched(work.savedLines, changesBetween(work.read.content, now.content)),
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
