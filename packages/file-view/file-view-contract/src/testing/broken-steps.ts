import type { DraftEvent, DraftStep } from '../draft-events.ts'
import type { FileDraft } from '../draft-state.ts'
import { stepDraft } from '../file-draft.ts'

export type StepDraft = (state: FileDraft, event: DraftEvent) => DraftStep

/** Takes a save it hears nothing of for one that failed, though it may still be on its way. */
export const givesUpInSilence: StepDraft = (state, event) =>
  stepDraft(
    state,
    event.kind === 'answered' && event.answer.kind === 'unknown'
      ? { ...event, answer: { kind: 'refused', reason: '' } }
      : event,
  )

/** Says that both are there once anything of the others came in, whatever became of it. */
export const claimsBothOnceMerged: StepDraft = (before, event) => {
  const { state, todo } = stepDraft(before, event)
  const { said } = state.notes
  if (said?.kind !== 'saved' || said === before.notes.said || before.othersSteps.length === 0)
    return { state, todo }
  return {
    state: { ...state, notes: { ...state.notes, said: { ...said, withOthers: true } } },
    todo,
  }
}

/** Remembers of a save the lines it put there, and not those it took out. */
export const forgetsWhatWasTakenOut: StepDraft = (before, event) => {
  const { state, todo } = stepDraft(before, event)
  return { state: { ...state, savedTakenOut: [] }, todo }
}

/** Asks the person to choose where the two sides went together well. */
export const asksOnceMerged: StepDraft = (state, event) =>
  stepDraft(
    state,
    event.kind === 'merged' && event.answer.kind === 'merged'
      ? { ...event, answer: { kind: 'unmerged', reason: '' } }
      : event,
  )

/** Goes on telling of an earlier save what the person has pressed again after. */
export const tellsOnAfterAPress: StepDraft = (before, event) => {
  const { state, todo } = stepDraft(before, event)
  if (event.kind !== 'press' || before.kind === 'clean') return { state, todo }
  const { lost, leftovers } = before.notes
  return { state: { ...state, notes: { ...state.notes, lost, leftovers } }, todo }
}

/** Takes what was told back once a save went through, though nobody pressed since. */
export const tellsNoMoreOnceSaved: StepDraft = (before, event) => {
  const { state, todo } = stepDraft(before, event)
  return state.kind === 'clean' && before.kind !== 'clean'
    ? { state: { ...state, notes: { ...state.notes, lost: [], leftovers: [] } }, todo }
    : { state, todo }
}
