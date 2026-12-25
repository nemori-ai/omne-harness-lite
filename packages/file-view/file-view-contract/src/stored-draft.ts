import type { FileContent } from './content.ts'
import type { DraftStep } from './draft-events.ts'
import type { FileDraft, FileVersion, OthersStep, Overlaps, UnsettledSave } from './draft-state.ts'
import { look, unsureOf, workOf, type Work } from './draft-work.ts'
import { openedFile } from './file-draft.ts'

const FORMAT = 2

/** What is kept of a file with a draft while nobody has it open. Plain data. */
export type StoredDraft = Readonly<{
  format: typeof FORMAT
  read: FileVersion
  draft: FileContent
  overlaps: Overlaps | null
  othersSteps: readonly OthersStep[]
  /** The save nobody has heard of yet, to be asked about first. */
  sent: Omit<UnsettledSave, 'before'> | null
  lastTicket: number
}>

/** The save to ask about, or to ask about again: until what came of it is in the draft, only the source can tell. */
function openSave(state: FileDraft): UnsettledSave | null {
  if (state.kind === 'unsure') return { ...state.sent, run: state.run, before: state.read }
  const step = state.kind === 'saving' ? state.step : state.catching
  switch (step?.kind) {
    case undefined:
    case 'looking':
    case 'composing':
      return null
    case 'sending':
      return state.kind === 'saving'
        ? { id: step.id, put: step.put, run: state.run, before: state.read }
        : null
    case 'reading-aside':
      return step.of.save
    case 'waiting':
    case 'merging':
      return step.incoming.kind === 'aside' ? step.incoming.of.save : step.incoming.save
  }
}

/** Null when there is no draft to keep. */
export function storedDraft(state: FileDraft): StoredDraft | null {
  if (state.kind === 'clean') return null
  const save = openSave(state)
  return {
    format: FORMAT,
    read: save === null ? state.read : save.before,
    draft: state.draft,
    overlaps: state.kind === 'overlapping' ? state.overlaps : null,
    othersSteps: state.othersSteps,
    sent: save === null ? null : { id: save.id, put: save.put, run: { ...save.run, aside: null } },
    lastTicket: state.lastTicket,
  }
}

/** The draft as it was left, about to catch up with what happened to the file meanwhile. What another version of this
 * format wrote is not read, and is for the person to keep or give up. */
export function reopened(stored: unknown, mergesByLines: boolean): DraftStep | null {
  if (!isStored(stored)) return null
  const { sent, format: _format, ...kept } = stored
  const work: Work = { ...workOf(openedFile(kept.read, mergesByLines)), ...kept }
  return sent === null ? look(work) : unsureOf(work, sent, sent.run)
}

type Shape = Readonly<Record<string, (value: unknown) => boolean>>

const isText = (value: unknown) => typeof value === 'string'
const isCount = (value: unknown) => Number.isInteger(value)
const isContent = (value: unknown) => isText(value) || value instanceof Uint8Array
const isNullOr = (is: (value: unknown) => boolean) => (value: unknown) =>
  value === null || is(value)
const isOf = (shape: Shape) => (value: unknown) =>
  typeof value === 'object' &&
  value !== null &&
  Object.entries(shape).every(([key, is]) => is(Reflect.get(value, key)))

const isSpan = isOf({ start: isCount, count: isCount })
const isPlace = isOf({
  id: isCount,
  was: isText,
  draft: isSpan,
  now: isSpan,
  by: isNullOr(isText),
})
const isOverlaps = (value: unknown) =>
  isOf({
    kind: kind => kind === 'lines',
    places: places => Array.isArray(places) && places.length > 0 && places.every(isPlace),
  })(value) ||
  isOf({
    kind: kind => kind === 'whole',
    id: isCount,
    was: isContent,
    by: isNullOr(isText),
  })(value)
const isStep = isOf({ from: isContent, to: isNullOr(isContent) })
const isRun = isOf({
  press: isText,
  writes: isCount,
  mostWrites: isCount,
  aside: aside => aside === null,
})
const isStoredShape = isOf({
  format: format => format === FORMAT,
  read: isOf({ content: isContent, version: isText }),
  draft: isContent,
  overlaps: isNullOr(isOverlaps),
  othersSteps: steps => Array.isArray(steps) && steps.every(isStep),
  sent: isNullOr(isOf({ id: isText, put: isContent, run: isRun })),
  lastTicket: isCount,
})
const isStored = (value: unknown): value is StoredDraft => isStoredShape(value)
