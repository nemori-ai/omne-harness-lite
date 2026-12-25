import { linesOf, type LineSpan } from '@omne-harness/line-changes'
import { sameContent, type FileContent } from './content.ts'
import {
  baseOf,
  changesBetween,
  hasAllOfOthers,
  lastSave,
  movedNotes,
  movedOverlaps,
  movedSave,
  othersChange,
  overlapsOf,
  stillLost,
  textAt,
  withLanded,
  withStep,
} from './draft-lines.ts'
import type { DraftEvent, DraftStep, DraftTodo, LookAnswer } from './draft-events.ts'
import type {
  Catching,
  DraftNotes,
  FileDraft,
  FileVersion,
  Leftover,
  LineOverlap,
  OverlappingFile,
  Overlaps,
  SaveRun,
  SavingFile,
  Sent,
  SourceIncoming,
  UnsureFile,
} from './draft-state.ts'
import {
  goOn,
  land,
  look,
  mergeAnswered,
  rebased,
  saying,
  shown,
  shownContent,
  takeIn,
  unsureOf,
  workOf,
  type Work,
} from './draft-work.ts'
import { linesAt, spliced } from './lines.ts'
import type { MergeAnswer } from './merging.ts'
import type { SaveAnswer, SaveOutcome, SetAside, SettledSave } from './saving.ts'

export const openedFile = (read: FileVersion, mergesByLines: boolean): FileDraft => ({
  kind: 'clean',
  read,
  notes: { others: [], justSaved: null, said: null, leftovers: [], lost: [] },
  isGone: false,
  isComposing: false,
  mergesByLines,
  othersSteps: [],
  heard: [],
  savedLines: [],
  savedTakenOut: [],
  lastTicket: 0,
  catching: null,
})

export function putFile(read: FileVersion): FileDraft {
  const file = openedFile(read, true)
  const said = { kind: 'saved', withOthers: false } as const
  return { ...file, ...lastSave('', read.content), notes: { ...file.notes, said } }
}

export const ownLines = (state: FileDraft): readonly LineSpan[] =>
  changesBetween(state.read.content, shownContent(state)).map(({ after }) => after)

const unchanged = (state: FileDraft): DraftStep => ({ state, todo: [] })

const isUnderWay = (state: FileDraft): boolean =>
  state.kind === 'unsure' ||
  (state.kind === 'saving' &&
    (state.step.kind === 'sending' || state.step.kind === 'reading-aside'))

function catchingOf(state: FileDraft): Catching | null {
  if (state.kind === 'unsure') return null
  if (state.kind !== 'saving') return state.catching
  const { step } = state
  return step.kind === 'looking' || step.kind === 'waiting' || step.kind === 'merging' ? step : null
}

export function stepDraft(state: FileDraft, event: DraftEvent): DraftStep {
  switch (event.kind) {
    case 'typed':
      return typed(state, event.draft)
    case 'composing': {
      const next = { ...state, isComposing: event.isComposing }
      const catching = catchingOf(state)
      const isHeld =
        catching?.kind === 'waiting' || (state.kind === 'saving' && state.step.kind === 'composing')
      return !event.isComposing && isHeld ? goOn(workOf(next), catching) : unchanged(next)
    }
    case 'drawn':
      return unchanged({ ...state, mergesByLines: event.mergesByLines })
    case 'press':
      return pressed(state, {
        press: event.press,
        writes: 0,
        mostWrites: event.mostWrites,
        aside: null,
      })
    case 'discard':
      return redrawn(state, state.read.content)
    case 'heard':
      return heard(state, event.by ?? null)
    case 'looked':
      return looked(state, event.ticket, event.answer)
    case 'aside-read':
      return asideRead(state, event.ticket, event.content)
    case 'merged':
      return merged(state, event.ticket, event.answer)
    case 'answered':
      return answered(state, event.id, event.answer)
    case 'outcome':
      return outcome(state, event.id, event.outcome)
    case 'put-back':
      return putBack(state, event.id)
    case 'let-be':
      return unchanged({
        ...state,
        savedLines: [],
        savedTakenOut: [],
        notes: { ...state.notes, lost: [] },
      })
  }
}

function typed(state: FileDraft, draft: FileContent, todo: readonly DraftTodo[] = []): DraftStep {
  const before = workOf(state)
  if (sameContent(before.draft, draft)) return unchanged(state)
  const moved = movedNotes(before.notes, before.draft, draft)
  const said = moved.said?.kind === 'saved' ? null : moved.said
  const notes = { ...moved, justSaved: null, said }
  if (state.kind !== 'clean' && isUnderWay(state))
    return { state: { ...state, draft, notes }, todo }
  const texts = { read: before.read.content, from: before.draft, to: draft }
  const overlaps = movedOverlaps(before.overlaps, texts)
  const work = {
    ...before,
    draft,
    notes,
    overlaps,
    run: before.overlaps !== null && overlaps === null ? null : before.run,
  }
  const catching = catchingOf(state)
  if (countOf(before.overlaps) !== countOf(overlaps))
    return goOn(work, rebased(work, catching), todo)
  // A merge under way was asked for another draft: its answer has it asked for again.
  return catching?.kind === 'merging' ? land(work, catching, todo) : goOn(work, catching, todo)
}

const countOf = (overlaps: Overlaps | null): number =>
  overlaps?.kind === 'lines' ? overlaps.places.length : Number(overlaps !== null)

const redrawn = (state: FileDraft, draft: FileContent): DraftStep =>
  typed(state, draft, shown(shownContent(state), draft))

function putBack(state: FileDraft, id: number): DraftStep {
  const lost = state.notes.lost.filter(each => each.id === id)
  const draft = shownContent(state)
  if (lost.length === 0 || typeof draft !== 'string') return unchanged(state)
  const pieces = lost.map(({ draft: at, mine }) => ({ at, put: linesOf(mine) }))
  return redrawn(state, spliced(linesOf(draft), pieces))
}

function pressed(state: FileDraft, run: SaveRun): DraftStep {
  switch (state.kind) {
    case 'clean':
    case 'saving':
      return unchanged(state)
    case 'drafted':
      return land(
        saying({ ...workOf(state), run, notes: { ...state.notes, lost: [] } }, null),
        state.catching,
      )
    case 'overlapping':
      return choicesAsked(state, run)
    case 'unsure':
      return state.step.kind === 'asking'
        ? {
            state: { ...state, pressedAgain: run },
            todo: [{ kind: 'ask', id: state.sent.id, times: 0 }],
          }
        : unchanged({ ...state, pressedAgain: run })
  }
}

function choicesAsked(state: OverlappingFile, run: SaveRun): DraftStep {
  let step: DraftStep = { state: { ...state, run }, todo: [] }
  const { overlaps, draft } = state
  if (overlaps.kind === 'lines' && !state.isComposing)
    for (const { id, was, draft: at } of overlaps.places)
      if (step.state.kind === 'overlapping' && textAt(draft, at) === was) {
        const next = chooseSide(step.state, id, 'now')
        step = { state: next.state, todo: [...step.todo, ...next.todo] }
      }
  if (step.state.kind !== 'overlapping') return step
  const left = step.state.overlaps
  const overlap = left.kind === 'lines' ? left.places[0].id : left.id
  return { state: step.state, todo: [...step.todo, { kind: 'point-to', overlap }] }
}

/** The person keeps the draft at an overlap, or takes what the file says there. An overlap that changed since it was
 * shown has another identity, and is chosen for anew. */
export function chooseSide(state: OverlappingFile, id: number, side: 'draft' | 'now'): DraftStep {
  const work = saying(workOf(state), null)
  const { overlaps, read, draft } = state
  if (overlaps.kind === 'whole') {
    if (overlaps.id !== id) return unchanged(state)
    const next = side === 'draft' ? draft : read.content
    const chosen = { ...work, draft: next, overlaps: null }
    return goOn(chosen, rebased(chosen, state.catching), shown(draft, next))
  }
  const place = overlaps.places.find(each => each.id === id)
  if (place === undefined || typeof draft !== 'string' || typeof read.content !== 'string')
    return unchanged(state)
  const rest = (grown: number) =>
    overlapsOf(
      overlaps.places
        .filter(each => each !== place)
        .map(each => (each.now.start < place.now.start ? each : shifted(each, grown))),
    )
  if (side === 'draft') {
    const left = { ...work, overlaps: rest(0) }
    return goOn(left, rebased(left, state.catching))
  }
  const put = linesAt(linesOf(read.content), place.now)
  const next = spliced(linesOf(draft), [{ at: place.draft, put }])
  const notes = movedNotes(work.notes, draft, next)
  const taken = othersChange(place.by, [
    { before: place.draft, after: { start: place.draft.start, count: put.length } },
  ])
  const left = {
    ...work,
    draft: next,
    overlaps: rest(put.length - place.draft.count),
    notes: { ...notes, others: [...notes.others, ...taken] },
  }
  return goOn(left, rebased(left, state.catching), shown(draft, next))
}

const shifted = (overlap: LineOverlap, by: number): LineOverlap => ({
  ...overlap,
  draft: { ...overlap.draft, start: overlap.draft.start + by },
})

function heard(state: FileDraft, by: string | null): DraftStep {
  const next = { ...state, heard: [...new Set([...state.heard, by])] }
  if (next.kind === 'unsure') {
    if (next.step.kind === 'comparing') return unchanged(next)
    return next.step.kind === 'looking'
      ? lookForLanded(next)
      : { state: next, todo: [{ kind: 'ask', id: next.sent.id, times: 0 }] }
  }
  const catching = catchingOf(next)
  if (isUnderWay(next) || (catching !== null && catching.kind !== 'looking')) return unchanged(next)
  return look(workOf(next), [], catching?.met ?? null)
}

function looked(state: FileDraft, ticket: number, answer: LookAnswer): DraftStep {
  const step = state.kind === 'unsure' ? state.step : catchingOf(state)
  if (step?.kind !== 'looking' || step.ticket !== ticket) return unchanged(state)
  if (answer.kind !== 'found') {
    const isGone = answer.kind === 'gone' || state.isGone
    if (state.kind === 'unsure')
      return unchanged({ ...state, isGone, step: { kind: 'asking', times: 0 } })
    const { notes } = state
    const said = isGone && notes.said?.kind === 'saved' ? null : notes.said
    const work = { ...saying(workOf(state), said), isGone, heard: [], run: null }
    return land(
      answer.kind === 'unreadable' && state.kind === 'saving'
        ? saying(work, { kind: 'not-read', reason: answer.reason })
        : work,
    )
  }
  const [first, ...more] = state.heard
  const by = first === undefined || more.length > 0 ? null : first
  const incoming = { kind: 'source', now: answer.now, by, save: null } as const
  if (state.kind === 'unsure') {
    const save = { ...state.sent, run: state.run, before: state.read }
    return compare({ ...state, heard: [] }, { ...incoming, save })
  }
  const work = { ...workOf(state), heard: [], isGone: false }
  if (answer.now.version !== state.read.version)
    return takeIn(work, baseOf(work.read.content, work.overlaps), incoming)
  return step.met === null || state.kind !== 'saving'
    ? land(work)
    : land(saying({ ...work, run: null }, { kind: 'not-caught-up' }))
}

function merged(state: FileDraft, ticket: number, answer: MergeAnswer): DraftStep {
  if (state.kind === 'unsure') {
    const { step } = state
    if (step.kind !== 'comparing' || step.ticket !== ticket) return unchanged(state)
    if (answer.kind === 'unmerged') return takeIn(heldBack(state), step.base, step.incoming)
    const isAllThere = answer.kind === 'merged' && !answer.changes.some(({ by }) => by === 'draft')
    const work = isAllThere ? { ...workOf(state), run: state.pressedAgain } : heldBack(state)
    return takeIn(work, withLanded(step.base, step.put, answer.changes), step.incoming)
  }
  const catching = catchingOf(state)
  return catching?.kind === 'merging' && catching.ticket === ticket
    ? mergeAnswered(workOf(state), catching, answer)
    : unchanged(state)
}

function answered(state: FileDraft, id: string, answer: SaveAnswer): DraftStep {
  if (state.kind !== 'saving' || state.step.kind !== 'sending' || state.step.id !== id)
    return unchanged(state)
  const { step, run } = state
  switch (answer.kind) {
    case 'unknown':
      return unsureOf(workOf(state), step, run)
    case 'renamed':
      return land({
        ...workOf(state),
        run: { ...run, press: answer.press, writes: run.writes - 1 },
      })
    default:
      return settled(state, step, answer, null)
  }
}

function heldBack(state: UnsureFile): Work {
  const work = { ...workOf(state), run: state.pressedAgain }
  return state.pressedAgain === null ? saying(work, { kind: 'not-there' }) : work
}

function outcome(state: FileDraft, id: string, came: SaveOutcome): DraftStep {
  if (state.kind !== 'unsure' || state.step.kind !== 'asking' || state.sent.id !== id)
    return unchanged(state)
  switch (came.kind) {
    case 'no-word': {
      const times = state.step.times + 1
      return {
        state: { ...state, step: { kind: 'asking', times } },
        todo: [{ kind: 'ask', id, times }],
      }
    }
    case 'never-arrived':
      return look(heldBack(state))
    case 'forgotten':
      return lookForLanded({
        ...state,
        notes: withLeftover(withMet(state.notes, came.aside), came.leftover),
      })
    default:
      return settled(state, state.sent, came, state.pressedAgain)
  }
}

function settled(
  state: SavingFile | UnsureFile,
  sent: Sent,
  answer: SettledSave,
  next: SaveRun | null,
): DraftStep {
  const work = { ...workOf(state), run: next }
  switch (answer.kind) {
    case 'saved':
      return saved(state, sent, answer, next)
    case 'conflict': {
      const kept = { ...work, notes: withMet(work.notes, answer.aside) }
      return look({ ...kept, run: next ?? state.run }, [], answer.version)
    }
    case 'refused':
    case 'unavailable':
      return land(next === null ? saying(work, answer) : work)
  }
}

const withLeftover = (notes: DraftNotes, more: Leftover | undefined): DraftNotes =>
  more === undefined ? notes : { ...notes, leftovers: [...notes.leftovers, more] }

const withMet = (notes: DraftNotes, aside: SetAside | undefined): DraftNotes =>
  withLeftover(notes, aside && { ...aside, isMet: true })

/** Told of until the next save: the writes that one press takes are one save. */
function leftoversKept({ kind, notes, run }: SavingFile | UnsureFile): readonly Leftover[] {
  if (run.aside !== null) return notes.leftovers
  return kind === 'unsure' || run.writes > 1 ? notes.leftovers.filter(({ isMet }) => isMet) : []
}

function saved(
  state: SavingFile | UnsureFile,
  sent: Sent,
  { version, aside, leftover }: Extract<SettledSave, { kind: 'saved' }>,
  next: SaveRun | null,
): DraftStep {
  const { read: before, run, draft, othersSteps } = state
  const read = { content: sent.put, version }
  // The second write for what was set aside brings in lines of others, not the person's.
  const lost = stillLost(
    state.notes.lost.map(each => ({ ...each, now: each.draft })),
    draft,
    sent.put,
  )
  const isAll = aside === undefined && lost.length === 0 && sameContent(draft, sent.put)
  const save =
    run.aside === null
      ? lastSave(before.content, sent.put)
      : movedSave(state, before.content, sent.put)
  const others = [...(state.notes.justSaved?.others ?? []), ...state.notes.others]
  const work: Work = {
    ...workOf(state),
    read,
    isGone: false,
    run: next,
    othersSteps: aside === undefined ? [] : othersSteps,
    ...save,
    notes: {
      others: [],
      justSaved: sameContent(draft, sent.put) ? { mine: save.savedLines, others } : null,
      said: isAll ? { kind: 'saved', withOthers: hasAllOfOthers(sent.put, othersSteps) } : null,
      leftovers: [...leftoversKept(state), ...(leftover === undefined ? [] : [leftover])],
      lost,
    },
  }
  if (aside === undefined) return land(work)
  const { overlaps: _none, ...watched } = work
  const ticket = work.lastTicket + 1
  return {
    state: {
      kind: 'saving',
      ...watched,
      lastTicket: ticket,
      run: { ...(next ?? run), aside },
      step: { kind: 'reading-aside', ticket, of: { aside, save: { ...sent, run, before } } },
    },
    todo: [{ kind: 'read-aside', ticket, aside }],
  }
}

function asideRead(state: FileDraft, ticket: number, content: FileContent | null): DraftStep {
  if (state.kind !== 'saving') return unchanged(state)
  const { step } = state
  if (step.kind !== 'reading-aside' || step.ticket !== ticket) return unchanged(state)
  const { aside, save } = step.of
  const { content: before } = save.before
  if (content !== null)
    return takeIn(workOf(state), before, { kind: 'aside', content, of: step.of })
  const othersSteps = withStep(state.othersSteps, { from: before, to: null })
  const work = { ...workOf(state), othersSteps, run: null }
  return land(saying(work, { kind: 'set-aside', aside, lines: [] }))
}

/** The source cannot tell whether the save came, so the content has to: what stands there as it was to be saved, was saved. */
function lookForLanded(state: UnsureFile): DraftStep {
  const ticket = state.lastTicket + 1
  return {
    state: { ...state, lastTicket: ticket, step: { kind: 'looking', ticket, met: null } },
    todo: [{ kind: 'look', ticket, met: null }],
  }
}

function compare(state: UnsureFile, incoming: SourceIncoming): DraftStep {
  const [base, { put }, now] = [state.read.content, state.sent, incoming.now.content]
  if (sameContent(put, now)) {
    const { version } = incoming.now
    return saved(state, state.sent, { kind: 'saved', version }, state.pressedAgain)
  }
  if (
    !state.mergesByLines ||
    sameContent(base, now) ||
    typeof base !== 'string' ||
    typeof put !== 'string' ||
    typeof now !== 'string'
  )
    return takeIn(heldBack(state), base, incoming)
  const ticket = state.lastTicket + 1
  return {
    state: {
      ...state,
      lastTicket: ticket,
      step: { kind: 'comparing', ticket, base, put, incoming },
    },
    todo: [{ kind: 'merge', ticket, request: { base, draft: put, now } }],
  }
}
