import type { DraftEvent, DraftStep } from '../src/draft-events.ts'
import type { FileDraft } from '../src/draft-state.ts'
import { shownContent } from '../src/draft-work.ts'
import { chooseSide, openedFile, stepDraft } from '../src/file-draft.ts'
import type { StepDraft } from '../src/testing/broken-steps.ts'
import type { SaveAnswer, SaveRequest } from '../src/saving.ts'
import { mergeOfTwo, placeIn, withPlace } from './two-places.ts'

/** How far a model goes. Each model sets its own before anything happens. */
export const bounds = {
  writes: 1,
  typed: 1,
  presses: 1,
  /** An overlap is settled for the draft without a word. */
  settles: false,
  /** What is said of the last save stays in the state, with what it was. */
  tells: false,
}

/** How the draft goes on. A model that has to fail puts a broken one here. */
export const reducer: { step: StepDraft } = { step: stepDraft }

const ORIGINAL = '0\n=\n1\n'
const OTHERS = ['a', 'b']
const MINE = ['x', 'y']

const holds = (text: string, value: string): boolean =>
  placeIn(text, 0) === value || placeIn(text, 1) === value

// One file, one window, others that write the same file, and answers that get lost. The steps of the draft are the ones
// the product takes. Reading and merging answer at once here; what happens in between is for the property tests.
let disk = ORIGINAL
let state: FileDraft = openedFile({ content: ORIGINAL, version: ORIGINAL }, true)
let wire: readonly SaveRequest[] = []
let reply: Readonly<{ id: string; answer: SaveAnswer }> | null = null
let landed: string | null = null
let writes = 0
let typed = 0
let presses = 0
let owed: readonly string[] = []
let seen: readonly string[] = []
let isUnseenLost = false
/** What others had written there as the draft began. */
let known: readonly string[] = []
let saved = ''
let replaced = ''
let isShort = false

const shown = (): string => String(shownContent(state))
const fileNow = (): string => String(state.read.content)

function follow(first: DraftStep) {
  let next: DraftStep | null = first
  while (next !== null) {
    const { state: come, todo }: DraftStep = next
    state = come
    next = null
    for (const each of todo) {
      if (each.kind === 'save') wire = [...wire, each.request]
      if (each.kind === 'look')
        next = reducer.step(come, {
          kind: 'looked',
          ticket: each.ticket,
          answer: { kind: 'found', now: { content: disk, version: disk } },
        })
      if (each.kind === 'merge')
        next = reducer.step(come, {
          kind: 'merged',
          ticket: each.ticket,
          answer: mergeOfTwo(each.request, bounds.settles),
        })
    }
  }
  seen = OTHERS.filter(value => seen.includes(value) || holds(shown(), value))
  // Nothing of the rest has a say in what is saved, and nothing waits for a ticket.
  const { said } = state.notes
  const isTold = bounds.tells && said?.kind === 'saved'
  state = {
    ...state,
    savedLines: isTold ? state.savedLines : [],
    savedTakenOut: isTold ? state.savedTakenOut : [],
    notes: { others: [], justSaved: null, said: isTold ? said : null, leftover: null, lost: [] },
    lastTicket: state.kind === 'overlapping' ? state.lastTicket : 0,
  }
}
const step = (event: DraftEvent) => follow(reducer.step(state, event))

function write(place: number, value = OTHERS[writes] ?? '') {
  if (writes >= bounds.writes) return
  disk = withPlace(disk, place, value)
  writes += 1
}
export const othersWriteFirst = () => write(0)
export const othersWriteSecond = () => write(1)
export const othersPutBack = () => write(0, '0')
export const newsComes = () => {
  if (fileNow() !== disk && state.heard.length === 0) step({ kind: 'heard' })
}

function type(value: string) {
  if (typed >= bounds.typed) return
  if (state.kind === 'clean') known = OTHERS.filter(each => holds(fileNow(), each))
  const before = placeIn(shown(), 0)
  typed += 1
  owed = MINE.filter(each => each === value || (owed.includes(each) && each !== before))
  step({ kind: 'typed', draft: withPlace(shown(), 0, value) })
}
export const personTypes = () => type(MINE[typed] ?? '')
export const personTakesOut = () => type('')
export const personSaves = () => {
  if (presses >= bounds.presses || state.kind === 'clean' || state.kind === 'saving') return
  presses += 1
  step({ kind: 'press', press: `p${presses}`, mostWrites: 2 })
}

export const saveArrives = () => {
  const [save, ...rest] = wire
  if (save === undefined) return
  wire = rest
  if (save.expected !== disk) {
    reply = { id: save.id, answer: { kind: 'conflict', version: disk } }
    return
  }
  const put = String(save.content)
  if (OTHERS.some(value => holds(disk, value) && !holds(put, value) && !seen.includes(value)))
    isUnseenLost = true
  isShort = OTHERS.some(value => holds(disk, value) && !holds(put, value) && !known.includes(value))
  replaced = placeIn(disk, 0)
  saved = placeIn(put, 0)
  disk = put
  landed = save.id
  owed = owed.filter(value => !holds(put, value))
  reply = { id: save.id, answer: { kind: 'saved', version: put } }
}
export const answerComes = () => {
  if (reply === null) return
  const { id, answer } = reply
  reply = null
  step({ kind: 'answered', id, answer })
}
export const answerIsLost = () => {
  if (state.kind !== 'saving' || state.step.kind !== 'sending') return
  reply = null
  step({ kind: 'answered', id: state.step.id, answer: { kind: 'unknown' } })
}

function sourceTells(isForgetful: boolean) {
  if (state.kind !== 'unsure') return
  const { id, put } = state.sent
  wire = wire.filter(save => save.id !== id)
  reply = null
  if (isForgetful) step({ kind: 'outcome', id, outcome: { kind: 'forgotten' } })
  else if (landed === id)
    step({ kind: 'outcome', id, outcome: { kind: 'saved', version: String(put) } })
  else step({ kind: 'outcome', id, outcome: { kind: 'never-arrived' } })
}
export const sourceKnows = () => sourceTells(false)
export const sourceForgot = () => sourceTells(true)

function choose(side: 'draft' | 'now') {
  if (state.kind !== 'overlapping' || state.overlaps.kind !== 'lines') return
  const [{ id }] = state.overlaps.places
  seen = OTHERS.filter(value => seen.includes(value) || placeIn(fileNow(), 0) === value)
  if (side === 'now') owed = owed.filter(value => placeIn(shown(), 0) !== value)
  follow(chooseSide(state, id, side))
}
export const personKeepsOwn = () => choose('draft')
export const personTakesTheirs = () => choose('now')

export const invDraftStays = () => owed.every(value => holds(shown(), value))
export const invNothingUnseenVanishes = () => !isUnseenLost
export const invAsksOnlyOnOverlap = () =>
  state.kind !== 'overlapping' ||
  (state.overlaps.kind === 'lines' &&
    state.overlaps.places.every(
      ({ was, draft, now }) =>
        draft.start === 0 &&
        now.start === 0 &&
        placeIn(shown(), 0) !== placeIn(was, 0) &&
        placeIn(fileNow(), 0) !== placeIn(was, 0) &&
        placeIn(shown(), 0) !== placeIn(fileNow(), 0),
    ))
export const invSavedIsThere = () => {
  if (state.notes.said?.kind !== 'saved') return true
  const there = placeIn(fileNow(), 0)
  return saved === '' ? there !== replaced : there === saved
}
export const invBothAreThere = () =>
  state.notes.said?.kind !== 'saved' || !state.notes.said.withOthers || !isShort
export const invNoLateSave = () =>
  state.kind === 'saving' || state.kind === 'unsure' || wire.length === 0
