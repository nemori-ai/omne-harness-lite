/** How far a batch of steps came. One step is asked of the helper at a time, and only forward: what became of a step is
 * settled when its answer comes and never changed after. */
export type StepNeed = Readonly<{
  onUnseen: boolean
  unseenIsFine: boolean
  /** It does nothing but look, so it may follow whatever nobody saw anything come of. */
  looks?: true
  /** It only moves the keyboard or puts something away, and what says itself where it goes does not go by that. */
  moves?: true
  aims?: true
  /** It only says where the pointer is. */
  points?: true
}>
export type Outcome = 'done' | 'sent' | 'refused' | 'unknown'
/** `not-done`: it never came to it. Why, the end of the batch says. */
export type StepEnd = Outcome | 'not-done'
export type Cut =
  | 'locked'
  | 'taken'
  | 'person'
  | 'cancelled'
  | 'overdue'
  | 'closed'
  | 'helper'
  | 'seat'
export type Ending = Cut | 'refused' | 'unknown' | 'unseen' | null

export type BatchState = Readonly<{
  steps: readonly StepNeed[]
  ends: readonly Outcome[]
  asked: boolean
  cut: Cut | null
  over: boolean
}>
export type BatchEvent =
  | Readonly<{ kind: 'begin' }>
  | Readonly<{ kind: 'answered'; step: number; outcome: Outcome }>
  | Readonly<{ kind: 'cut'; why: Cut }>
  /** The helper is gone, and with it the answer to what was asked last. */
  | Readonly<{ kind: 'lost' }>
export type BatchEffect =
  | Readonly<{ do: 'ask'; step: number }>
  | Readonly<{ do: 'halt' }>
  | Readonly<{ do: 'end'; ends: readonly StepEnd[]; why: Ending }>
type Step = Readonly<{ state: BatchState; effects: readonly BatchEffect[] }>

export const batchOf = (steps: readonly StepNeed[]): BatchState => ({
  steps,
  ends: [],
  asked: false,
  cut: null,
  over: false,
})

const still = (state: BatchState): Step => ({ state, effects: [] })

function end(state: BatchState, why: Ending): Step {
  const ends = state.steps.map((_, at) => state.ends[at] ?? 'not-done')
  return { state: { ...state, asked: false, over: true }, effects: [{ do: 'end', ends, why }] }
}

/** The step that the next one counts on: a key goes by none that only pointed and that nobody saw anything come of. */
function basisOf({ steps, ends }: BatchState, next: StepNeed): number {
  let at = ends.length - 1
  while (next.aims !== true && steps[at]?.points === true && ends[at] === 'sent') at -= 1
  return at
}

function onward(state: BatchState): Step {
  const step = state.ends.length
  const next = state.steps[step]
  if (next === undefined) return end(state, state.cut === 'seat' ? 'seat' : null)
  if (state.cut !== null) return end(state, state.cut)
  const at = basisOf(state, next)
  if (
    state.ends[at] === 'sent' &&
    next.looks !== true &&
    !(state.steps[at]!.unseenIsFine && next.onUnseen) &&
    !(state.steps[at]!.moves === true && next.aims === true)
  )
    return end(state, 'unseen')
  return { state: { ...state, asked: true }, effects: [{ do: 'ask', step }] }
}

function settled(state: BatchState, outcome: Outcome): Step {
  const after = { ...state, asked: false, ends: [...state.ends, outcome] }
  if (outcome === 'unknown') return end(after, state.cut ?? 'unknown')
  if (outcome === 'refused') return end(after, state.cut ?? 'refused')
  return onward(after)
}

export function stepBatch(state: BatchState, event: BatchEvent): Step {
  if (state.over) return still(state)
  switch (event.kind) {
    case 'begin':
      return state.asked || state.ends.length > 0 ? still(state) : onward(state)
    case 'answered':
      return state.asked && event.step === state.ends.length
        ? settled(state, event.outcome)
        : still(state)
    case 'cut': {
      if (state.cut !== null) return still(state)
      const cut = { ...state, cut: event.why }
      return state.asked ? { state: cut, effects: [{ do: 'halt' }] } : end(cut, event.why)
    }
    case 'lost':
      return state.asked ? settled(state, 'unknown') : end(state, state.cut ?? 'closed')
  }
}
