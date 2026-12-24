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

/** Asks the person to choose where the two sides went together well. */
export const asksOnceMerged: StepDraft = (state, event) =>
  stepDraft(
    state,
    event.kind === 'merged' && event.answer.kind === 'merged'
      ? { ...event, answer: { kind: 'unmerged', reason: '' } }
      : event,
  )
